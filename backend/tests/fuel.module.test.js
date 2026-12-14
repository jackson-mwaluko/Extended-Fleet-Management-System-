import { beforeEach, describe, expect, it, vi } from 'vitest';
import Decimal from 'decimal.js';

// Fuel module: loss calculation, tank readings, prices, stations, case workflow
// and recovery. The database is mocked; the maths runs for real.
const db = vi.hoisted(() => ({
  fuelLossCase: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })), update: vi.fn() },
  fuelLossCaseEvent: { create: vi.fn(async () => ({})) },
  fuelLossRecovery: { create: vi.fn(async ({ data }) => ({ id: 'r1', ...data })) },
  fuelModuleSetting: { findUnique: vi.fn(async () => null), upsert: vi.fn(async ({ create }) => create) },
  setting: { findMany: vi.fn(async () => []), upsert: vi.fn(async () => ({})) },
  employee: { findUnique: vi.fn(async () => ({ userId: 'driver-user' })) },
  $transaction: vi.fn(async (fn) => fn(db)),
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({})) }));

const {
  computeLoss, tankReadings, actualDistance, idleDaysFromHistory, applyLossAction, recordRecovery,
} = await import('../src/services/fuel/loss.service.js');
const { pickPrice, priceChangePct } = await import('../src/services/fuel/price.service.js');
const { stationData, withCredit } = await import('../src/services/fuel/station.service.js');
const { getFuelOperationalSettings, normaliseSettings, saveFuelSettings } = await import('../src/services/fuel/settings.service.js');
const { DEFAULT_SETTINGS } = await import('../src/services/fuel/constants.js');
const { addTrip, finishGroup } = await import('../src/services/fuel/efficiency.service.js');
const { notify } = await import('../src/services/notification.service.js');
const { FLEET_ROLE_BUNDLES, FLEET_PERMISSION_KEYS } = await import('../src/config/fleetPermissions.js');

const S = { ...DEFAULT_SETTINGS };
const fill = (litres, price, currency = 'TZS') => ({ litres, totalAmount: litres * price, currency });

beforeEach(() => { vi.clearAllMocks(); });

it('loads operational fuel settings without querying payroll recovery or budget settings', async () => {
  db.fuelModuleSetting.findUnique.mockResolvedValueOnce({ noUpdateHours: 12 });
  await expect(getFuelOperationalSettings('c1')).resolves.toMatchObject({ noUpdateHours: 12 });
  expect(db.setting.findMany).not.toHaveBeenCalled();
});

describe('computeLoss', () => {
  it('finds the excess beyond expected plus tolerance, and its value', () => {
    // 1,000 km at 35 L/100km = 350 L expected; 5% tolerance = 17.5 L.
    const r = computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(250, 3000), fill(170, 3000)], tankStart: 100, tankEnd: 80, settings: S });
    expect(r.ok).toBe(true);
    expect(r.usedLitres).toBe(440); // 100 + 420 − 80
    expect(r.expectedLitres).toBe(350);
    expect(r.toleranceLitres).toBe(17.5);
    expect(r.excessLitres).toBe(72.5);
    expect(r.excessAmount).toBe(217500);
    expect(r.overRatio).toBe(1.257);
    expect(r.actualLPer100).toBe(44);
    expect(r.opens).toBe(true);
    expect(r.readingMissing).toBe(false);
  });

  it('does not open a case within tolerance or under the minimum litres', () => {
    expect(computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(365, 3000)], tankStart: 0, tankEnd: 0, settings: S }).opens).toBe(false);
    const small = computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(380, 3000)], tankStart: 0, tankEnd: 0, settings: S });
    expect(small.excessLitres).toBe(12.5);
    expect(small.opens).toBe(false); // below 20 L
  });

  it('takes the tank as unchanged when a reading is missing, and flags it', () => {
    const r = computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(450, 3000)], tankStart: 120, tankEnd: null, settings: S });
    expect(r.readingMissing).toBe(true);
    expect(r.usedLitres).toBe(450);
    expect(r.opens).toBe(true);
    expect(computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(450, 3000)], settings: { ...S, requireEndTankReading: true } }).opens).toBe(false);
  });

  it('allows idle litres for border and delay days', () => {
    const r = computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(420, 3000)], tankStart: 0, tankEnd: 0, idleDays: 2, settings: { ...S, idleAllowanceLitresPerDay: 25 } });
    expect(r.expectedLitres).toBe(400);
    expect(r.excessLitres).toBe(0);
  });

  it('falls back to the planned distance and refuses without distance, rate or fuel', () => {
    expect(computeLoss({ plannedKm: 500, litresPer100Km: 30, issues: [fill(200, 3000)], settings: S }).kmSource).toBe('PLANNED');
    expect(computeLoss({ litresPer100Km: 30, issues: [fill(200, 3000)], settings: S }).reason).toBe('NO_DISTANCE');
    expect(computeLoss({ actualKm: 500, issues: [fill(200, 3000)], settings: S }).reason).toBe('NO_CONSUMPTION_RATE');
    expect(computeLoss({ actualKm: 500, litresPer100Km: 30, issues: [], settings: S }).reason).toBe('NO_FUEL_ISSUED');
  });

  it('prices the excess in the currency most litres were bought in', () => {
    const r = computeLoss({ actualKm: 1000, litresPer100Km: 35, issues: [fill(300, 3000, 'TZS'), fill(150, 1.2, 'USD')], tankStart: 0, tankEnd: 0, settings: S });
    expect(r.currency).toBe('TZS');
    expect(r.pricePerLitre).toBe(3000);
    expect(r.mixedCurrency).toBe(true);
  });
});

describe('trip readings', () => {
  it('reads the start tank from the first update and the end from the post-trip check', () => {
    const t = tankReadings({
      updates: [{ updateDate: '2026-12-02', fuelLevel: 90 }, { updateDate: '2026-12-01', fuelLevel: 110 }],
      fills: [{ filledAt: '2026-12-01T10:00:00Z', tankLevelBefore: 100 }],
      postTripFuel: 60,
    });
    expect(t).toMatchObject({ start: 110, startSource: 'DAILY_UPDATE', end: 60, endSource: 'POST_TRIP' });
  });

  it('ignores a last daily update older than the last fill', () => {
    const t = tankReadings({
      updates: [{ updateDate: '2026-12-01', fuelLevel: 110 }, { updateDate: '2026-12-02', fuelLevel: 90 }],
      fills: [{ filledAt: '2026-12-03T10:00:00Z', tankLevelAfter: 400 }],
    });
    expect(t).toMatchObject({ end: 400, endSource: 'FILL_GAUGE' });
  });

  it('uses the odometer, then daily-update odometers', () => {
    expect(actualDistance({ compliance: { distanceKm: 812 } })).toEqual({ km: 812, source: 'ODOMETER' });
    expect(actualDistance({ compliance: { startOdometer: 1000, endOdometer: 1900 } })).toEqual({ km: 900, source: 'ODOMETER' });
    expect(actualDistance({ updates: [{ odometer: 5000 }, { odometer: 5600 }] })).toEqual({ km: 600, source: 'DAILY_UPDATES' });
    expect(actualDistance({ updates: [{ odometer: 5000 }] })).toEqual({ km: null, source: null });
  });

  it('counts days at the border and delayed', () => {
    const days = idleDaysFromHistory([
      { toStatus: 'IN_TRANSIT', createdAt: '2026-12-01T00:00:00Z' },
      { toStatus: 'AT_BORDER', createdAt: '2026-12-02T00:00:00Z' },
      { toStatus: 'IN_TRANSIT', createdAt: '2026-12-03T12:00:00Z' },
      { toStatus: 'DELAYED', createdAt: '2026-12-04T00:00:00Z' },
    ], '2026-12-04T12:00:00Z');
    expect(days).toBe(2);
  });
});

describe('prices', () => {
  const prices = [
    { id: 'a', stationId: 's1', fuelType: 'DIESEL', pricePerLitre: 3100, currency: 'TZS', effectiveFrom: '2026-11-01' },
    { id: 'b', stationId: 's1', fuelType: 'DIESEL', pricePerLitre: 3200, currency: 'TZS', effectiveFrom: '2026-12-01' },
    { id: 'c', region: 'Mbeya', country: 'TZ', fuelType: 'DIESEL', pricePerLitre: 3300, currency: 'TZS', effectiveFrom: '2026-10-01' },
    { id: 'd', stationId: 's1', fuelType: 'PETROL', pricePerLitre: 3500, currency: 'TZS', effectiveFrom: '2026-12-01' },
  ];
  it('takes the station price in force on the date', () => {
    expect(pickPrice(prices, { stationId: 's1', date: '2026-11-15' })).toMatchObject({ pricePerLitre: 3100, level: 'STATION' });
    expect(pickPrice(prices, { stationId: 's1', date: '2026-12-05' })).toMatchObject({ pricePerLitre: 3200 });
    expect(pickPrice(prices, { stationId: 's1', fuelType: 'PETROL', date: '2026-12-05' })).toMatchObject({ pricePerLitre: 3500 });
  });
  it('falls back to the region when the station has no price', () => {
    expect(pickPrice(prices, { stationId: 's9', region: 'mbeya', country: 'tz', date: '2026-12-05' })).toMatchObject({ pricePerLitre: 3300, level: 'REGION' });
    expect(pickPrice(prices, { stationId: 's9', date: '2026-12-05' })).toBeNull();
  });
  it('works out the change from the price before', () => {
    expect(priceChangePct(3000, 3150)).toBe(5);
    expect(priceChangePct(null, 3150)).toBeNull();
  });
});

describe('stations', () => {
  it('needs a name, valid terms, and a credit limit for credit', () => {
    expect(() => stationData({})).toThrow('Station name is required');
    expect(() => stationData({ name: 'Puma Tunduma', paymentTerms: ['BARTER'] })).toThrow('Payment terms');
    expect(() => stationData({ name: 'Puma Tunduma', paymentTerms: ['CREDIT'] })).toThrow('credit limit');
    const ok = stationData({ name: ' Puma Tunduma ', paymentTerms: ['credit', 'cash'], defaultPaymentTerm: 'CREDIT', creditLimit: 5000000, creditDays: 30, contacts: [{ name: 'Asha', phone: '+255700000000' }, {}] });
    expect(ok).toMatchObject({ name: 'Puma Tunduma', paymentTerms: ['CREDIT', 'CASH'], defaultPaymentTerm: 'CREDIT', creditLimit: 5000000, fuelTypes: ['DIESEL'] });
    expect(ok.contacts).toHaveLength(1);
  });
  it('refuses a default term the station does not accept', () => {
    expect(() => stationData({ name: 'X', paymentTerms: ['CASH'], defaultPaymentTerm: 'CREDIT' })).toThrow('default payment term');
  });
  it('reports credit used, available and the alert level', () => {
    expect(withCredit({ creditLimit: 1000000 }, { used: 850000, fills: 3 }, 80)).toMatchObject({ creditUsed: 850000, creditAvailable: 150000, creditUsedPct: 85, creditAlert: 'NEAR' });
    expect(withCredit({ creditLimit: 1000000 }, { used: 1200000 }, 80).creditAlert).toBe('OVER');
    expect(withCredit({ creditLimit: null }, null).creditAlert).toBeNull();
  });
});

describe('settings', () => {
  it('fills in defaults and refuses nonsense', async () => {
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normaliseSettings({ tolerancePercent: '7.5', approvalThresholdAmount: '500000' })).toMatchObject({ tolerancePercent: 7.5, approvalThresholdAmount: 500000 });
    await expect(saveFuelSettings('c1', { tolerancePercent: 80 }, 'u1')).rejects.toThrow('Tolerance above 50%');
    await expect(saveFuelSettings('c1', { loadedNoFuelAmberHours: 10, loadedNoFuelRedHours: 4 }, 'u1')).rejects.toThrow('red alert');
    await expect(saveFuelSettings('c1', { tolerancePercent: 6 }, 'u1')).resolves.toMatchObject({ tolerancePercent: 6 });
  });
});

describe('loss case workflow', () => {
  const base = { id: 'k1', companyId: 'c1', status: 'DETECTED', excessAmount: 300000, excessLitres: 100, employeeId: 'e1', tripNumber: 'T-1', horseReg: 'T 123 ABC' };
  const user = { id: 'u1' };

  it('notifies the driver when asked for an explanation', async () => {
    db.fuelLossCase.findUnique.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, status: 'DRIVER_NOTIFIED' });
    await applyLossAction('k1', 'NOTIFY_DRIVER', {}, user);
    expect(db.fuelLossCase.updateMany).toHaveBeenCalledWith({ where: { id: 'k1', status: 'DETECTED' }, data: expect.objectContaining({ status: 'DRIVER_NOTIFIED' }) });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'driver-user', type: 'FUEL_LOSS' }));
  });

  it('needs a cause to confirm, and never confirms mechanical faults against the driver', async () => {
    db.fuelLossCase.findUnique.mockResolvedValue(base);
    await expect(applyLossAction('k1', 'CONFIRM', {}, user)).rejects.toThrow('Choose the cause');
    await expect(applyLossAction('k1', 'CONFIRM', { cause: 'MECHANICAL' }, user)).rejects.toThrow('workshop');
  });

  it('holds cases above the approval amount until management approves', async () => {
    db.fuelModuleSetting.findUnique.mockResolvedValue({ approvalThresholdAmount: 200000 });
    // Automatic payroll recovery off: the case waits for HR.
    db.setting.findMany.mockResolvedValue([{ key: 'company.c1.fuel.autoRecoverInPayroll', value: 'false' }]);
    db.fuelLossCase.findUnique.mockResolvedValue({ ...base, status: 'CONFIRMED' });
    await expect(applyLossAction('k1', 'SEND_TO_HR', {}, user)).rejects.toThrow('management approval');
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ ...base, status: 'CONFIRMED', approvedAt: new Date() }).mockResolvedValueOnce({ ...base, status: 'READY_FOR_HR' });
    await applyLossAction('k1', 'SEND_TO_HR', {}, user);
    expect(db.fuelLossCase.updateMany).toHaveBeenLastCalledWith({ where: { id: 'k1', status: 'CONFIRMED' }, data: expect.objectContaining({ status: 'READY_FOR_HR' }) });
    db.fuelModuleSetting.findUnique.mockResolvedValue(null);
    db.setting.findMany.mockResolvedValue([]);
  });

  it('sends a confirmed over-ration case straight into payroll recovery by default', async () => {
    db.setting.findMany.mockResolvedValue([{ key: 'company.c1.fuel.recoveryInstalments', value: '3' }]);
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ ...base, status: 'CONFIRMED' }).mockResolvedValueOnce({ ...base, status: 'RECOVERING' });
    notify.mockClear();
    await applyLossAction('k1', 'SEND_TO_HR', {}, user);
    const call = db.fuelLossCase.updateMany.mock.calls.at(-1)[0];
    expect(call.where).toEqual({ id: 'k1', status: 'CONFIRMED' });
    expect(call.data).toMatchObject({ status: 'RECOVERING', recoveryAmount: 300000, instalments: 3, monthlyAmount: 100000, balance: 300000 });
    expect(call.data.startPeriod).toMatch(/^\d{4}-\d{2}$/);
    expect(db.fuelLossCaseEvent.create.mock.calls.at(-1)[0].data).toMatchObject({ action: 'SEND_TO_HR', toStatus: 'RECOVERING' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Fuel loss to be recovered from your salary' }));
    db.setting.findMany.mockResolvedValue([]);
  });

  it('saves the payroll recovery settings', async () => {
    await saveFuelSettings('c1', { autoRecoverInPayroll: false, recoveryInstalments: 4 }, 'u1');
    expect(db.setting.upsert).toHaveBeenCalledWith({ where: { key: 'company.c1.fuel.autoRecoverInPayroll' }, update: { value: 'false' }, create: { key: 'company.c1.fuel.autoRecoverInPayroll', value: 'false' } });
    expect(db.setting.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'company.c1.fuel.recoveryInstalments' }, update: { value: '4' } }));
    await expect(saveFuelSettings('c1', { recoveryInstalments: 0 }, 'u1')).rejects.toThrow('1 to 36');
  });

  it('lets HR set a plan no larger than the case', async () => {
    db.fuelLossCase.findUnique.mockResolvedValue({ ...base, status: 'READY_FOR_HR' });
    await expect(applyLossAction('k1', 'HR_ACCEPT', { recoveryAmount: 400000, instalments: 2, startPeriod: '2027-01' }, user)).rejects.toThrow('more than the case amount');
    await expect(applyLossAction('k1', 'HR_ACCEPT', { instalments: 3, startPeriod: 'Jan' }, user)).rejects.toThrow('YYYY-MM');
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ ...base, status: 'READY_FOR_HR' }).mockResolvedValueOnce({ ...base, status: 'RECOVERING' });
    await applyLossAction('k1', 'HR_ACCEPT', { instalments: 3, startPeriod: '2027-01' }, user);
    expect(db.fuelLossCase.updateMany).toHaveBeenLastCalledWith({ where: { id: 'k1', status: 'READY_FOR_HR' }, data: expect.objectContaining({ status: 'RECOVERING', recoveryAmount: 300000, monthlyAmount: 100000, balance: 300000 }) });
  });

  it('refuses a step from the wrong status, and loses cleanly to a concurrent change', async () => {
    db.fuelLossCase.findUnique.mockResolvedValue({ ...base, status: 'RECOVERED' });
    await expect(applyLossAction('k1', 'WAIVE', { note: 'x' }, user)).rejects.toThrow('not possible now');
    db.fuelLossCase.findUnique.mockResolvedValue(base);
    db.fuelLossCase.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(applyLossAction('k1', 'REVIEW', {}, user)).rejects.toThrow('Someone else');
  });
});

describe('recovery', () => {
  it('records an instalment and closes the case at zero', async () => {
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ id: 'k1', companyId: 'c1', status: 'RECOVERING', balance: 100000 }).mockResolvedValueOnce({ balance: 0 });
    const row = await recordRecovery('k1', { amount: 100000, period: '2027-01' }, { id: 'hr1' });
    expect(row).toMatchObject({ amount: 100000, balanceAfter: 0, source: 'PAYROLL' });
    expect(db.fuelLossCase.update).toHaveBeenCalledWith({ where: { id: 'k1' }, data: { status: 'RECOVERED' } });
  });
  it('never takes more than the balance', async () => {
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ id: 'k1', companyId: 'c1', status: 'RECOVERING', balance: 50000 });
    db.fuelLossCase.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(recordRecovery('k1', { amount: 90000, period: '2027-01' }, { id: 'hr1' })).rejects.toThrow('more than the 50000');
  });
  it('only once HR has accepted the case', async () => {
    db.fuelLossCase.findUnique.mockResolvedValueOnce({ id: 'k1', status: 'CONFIRMED', balance: null });
    await expect(recordRecovery('k1', { amount: 1, period: '2027-01' }, { id: 'hr1' })).rejects.toThrow('HR has accepted');
  });
});

describe('efficiency groups', () => {
  it('compares litres with expected only where a rate is known', () => {
    const g = { key: 'v1', label: 'T 123', trips: 0, km: new Decimal(0), litres: new Decimal(0), expected: new Decimal(0), litresWithExpected: new Decimal(0) };
    addTrip(g, { km: 1000, litres: 400, expected: 350 });
    addTrip(g, { km: 500, litres: 200, expected: null });
    expect(finishGroup(g)).toMatchObject({ trips: 2, km: 1500, litres: 600, expectedLitres: 350, lPer100: 40, kmPerL: 2.5, overRatio: 1.143, excessLitres: 50 });
  });
});

describe('fuel permissions', () => {
  it('defines every key the bundles use, with Fuel Manager, Fuel Officer, HR and driver roles', () => {
    for (const k of [...FLEET_ROLE_BUNDLES.FUEL_MANAGER, ...FLEET_ROLE_BUNDLES.FUEL_OFFICER, ...FLEET_ROLE_BUNDLES.HR_MANAGER]) expect(FLEET_PERMISSION_KEYS.has(k)).toBe(true);
    expect(FLEET_ROLE_BUNDLES.FUEL_MANAGER).toEqual(expect.arrayContaining(['fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.decide', 'fleet.fuel.settings']));
    expect(FLEET_ROLE_BUNDLES.FUEL_OFFICER).toEqual(expect.arrayContaining(['fleet.fuel.prep', 'fleet.fuel.loss.open']));
    expect(FLEET_ROLE_BUNDLES.HR_MANAGER).toEqual(['fleet.fuel.recovery.manage']);
    expect(FLEET_ROLE_BUNDLES.DRIVER).toContain('fleet.fuel.loss.explain');
    expect(FLEET_ROLE_BUNDLES.FUEL_OFFICER).not.toContain('fleet.fuel.loss.decide');
  });
});
