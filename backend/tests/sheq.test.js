import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: { serviceReport: { findFirst: vi.fn(), findMany: vi.fn() } } }));
import { sequenceRaw, thisYear } from './helpers/sheqSequence.js';

import prisma from '../src/config/prisma.js';
import { CATEGORY_CATALOGUE, resolveRouting } from '../src/config/sheqCategories.js';
import { nextReportNumber, slaTargets, canTransition } from '../src/services/sheq/report.service.js';

beforeEach(() => vi.clearAllMocks());

describe('category catalogue integrity', () => {
  it('every category has bilingual labels, an area and a responsible area', () => {
    for (const c of CATEGORY_CATALOGUE) {
      expect(c.labelEn, `${c.code}.en`).toBeTruthy();
      expect(c.labelSw, `${c.code}.sw`).toBeTruthy();
      expect(c.serviceArea).toBeTruthy();
      expect(resolveRouting(c).responsibleArea).toBeTruthy();
    }
  });
  it('has no duplicate area+code pairs', () => {
    const keys = CATEGORY_CATALOGUE.map((c) => `${c.serviceArea}:${c.code}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('driver-visible categories exist and route sensibly', () => {
    const driver = CATEGORY_CATALOGUE.filter((c) => c.driverVisible);
    expect(driver.length).toBeGreaterThan(5);
    const breakdown = CATEGORY_CATALOGUE.find((c) => c.code === 'VEHICLE_BREAKDOWN');
    expect(resolveRouting(breakdown).responsibleArea).toBe('WORKSHOP');
    expect(resolveRouting(breakdown).supportingAreas).toContain('FLEET');
    expect(resolveRouting(breakdown).workshopPending).toBe(true);
  });
  it('routes ICT, SHEQ, Workshop and Facilities issues to the correct team', () => {
    expect(resolveRouting(CATEGORY_CATALOGUE.find((c) => c.code === 'LAPTOP_NO_DISPLAY')).responsibleArea).toBe('ICT');
    expect(resolveRouting(CATEGORY_CATALOGUE.find((c) => c.code === 'FIRE_HAZARD')).responsibleArea).toBe('SAFETY');
    expect(resolveRouting(CATEGORY_CATALOGUE.find((c) => c.code === 'ENGINE_PROBLEM')).responsibleArea).toBe('WORKSHOP');
    expect(resolveRouting(CATEGORY_CATALOGUE.find((c) => c.serviceArea === 'FACILITIES' && c.code === 'ELECTRICITY')).responsibleArea).toBe('FACILITIES');
  });
  it('cross-team categories carry supporting areas', () => {
    const cargoDamage = CATEGORY_CATALOGUE.find((c) => c.code === 'CARGO_DAMAGE');
    expect(resolveRouting(cargoDamage).supportingAreas).toContain('SAFETY');
  });
});

describe('report numbering', () => {
  // Numbers come from a per-year sequence, seeded from the highest number already used.
  it('starts at 000001 for the year when none exist', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.serviceReport.findMany.mockResolvedValue([]);
    expect(await nextReportNumber()).toBe(`SR-${thisYear()}-000001`);
    expect(await nextReportNumber()).toBe(`SR-${thisYear()}-000002`);
  });
  it('increments from the last number', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.serviceReport.findMany.mockResolvedValue([{ reportNumber: `SR-${thisYear()}-000041` }, { reportNumber: `SR-${thisYear()}-000007` }]);
    expect(await nextReportNumber()).toBe(`SR-${thisYear()}-000042`);
  });
});

describe('SLA targets by severity', () => {
  it('critical acks within 5 minutes; minor within 4 hours', () => {
    const from = new Date('2026-01-01T00:00:00Z');
    expect(slaTargets('CRITICAL', from).slaAckBy.toISOString()).toBe('2026-01-01T00:05:00.000Z');
    expect(slaTargets('MINOR', from).slaAckBy.toISOString()).toBe('2026-01-01T04:00:00.000Z');
  });
});

describe('status machine', () => {
  it('permits sensible transitions and rejects skips', () => {
    expect(canTransition('SUBMITTED', 'ASSIGNED')).toBe(true);
    expect(canTransition('IN_PROGRESS', 'RESOLVED')).toBe(true);
    expect(canTransition('RESOLVED', 'CLOSED')).toBe(true);
    expect(canTransition('SUBMITTED', 'CLOSED')).toBe(false);
    expect(canTransition('CLOSED', 'IN_PROGRESS')).toBe(false);
  });
  it('allows reopening a closed report', () => {
    expect(canTransition('CLOSED', 'REOPENED')).toBe(true);
    expect(canTransition('REOPENED', 'ASSIGNED')).toBe(true);
  });
});
