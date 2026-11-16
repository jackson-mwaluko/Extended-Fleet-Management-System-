import { describe, expect, it, vi, beforeEach } from 'vitest';

const findFirst = vi.fn();
vi.mock('../src/config/prisma.js', () => ({
  default: {
    safetyChecklistTemplate: { findFirst: (...a) => findFirst(...a) },
    $transaction: vi.fn(),
  },
}));

const {
  BUILT_IN, resolveChecklist, prepareItems, slugCode, CHECKLIST_KINDS,
} = await import('../src/services/fleet/checklistTemplate.service.js');

beforeEach(() => { findFirst.mockReset(); findFirst.mockResolvedValue(null); });

describe('nothing changes for drivers until SHEQ changes it', () => {
  // These are the exact 21 codes the backend used to hardcode and both
  // clients used to repeat. If this test fails, an upgrade silently altered
  // the checklist on every driver's phone.
  const ORIGINAL_CODES = [
    'SERVICE_BRAKES', 'PARKING_BRAKE', 'STEERING', 'TYRES_FRONT_LEFT', 'TYRES_FRONT_RIGHT',
    'TYRES_REAR', 'ENGINE', 'OIL_LEAK', 'COOLANT', 'SUSPENSION', 'HEADLIGHTS', 'BRAKE_LIGHTS',
    'INDICATORS', 'BATTERY', 'DASHBOARD_WARNINGS', 'MIRRORS', 'WINDSCREEN', 'DOORS',
    'FIRE_EXTINGUISHER', 'TRIANGLES', 'FIRST_AID',
  ];

  it('keeps the built-in condition questions exactly as they were', () => {
    expect(BUILT_IN.POST_TRIP.filter((i) => i.answerType === 'RATING').map((i) => i.code)).toEqual(ORIGINAL_CODES);
  });

  // The one deliberate addition: the end-of-trip odometer, which fills the
  // vehicle logbook. A reading, so an older phone that never sends it is
  // still accepted (see fleet.postTripLogbook.test.js).
  it('adds only the end-of-trip odometer reading after them', () => {
    expect(BUILT_IN.POST_TRIP.filter((i) => i.answerType !== 'RATING').map((i) => [i.code, i.answerType])).toEqual([['END_ODOMETER', 'ODOMETER']]);
  });

  it('keeps brakes and steering critical, and nothing else', () => {
    expect(BUILT_IN.POST_TRIP.filter((i) => i.critical).map((i) => i.code))
      .toEqual(['SERVICE_BRAKES', 'PARKING_BRAKE', 'STEERING']);
  });

  it('serves the built-in list when a company has no template', async () => {
    const checklist = await resolveChecklist('company-1', 'POST_TRIP');
    expect(checklist.source).toBe('BUILT_IN');
    expect(checklist.items).toHaveLength(22); // 21 condition questions + the odometer reading
    expect(checklist.templateId).toBeNull();
  });

  it('serves it when the database is unreachable rather than handing back nothing', async () => {
    findFirst.mockRejectedValue(new Error('connection lost'));
    const checklist = await resolveChecklist('company-1', 'POST_TRIP');
    expect(checklist.source).toBe('BUILT_IN');
    expect(checklist.items.length).toBeGreaterThan(0);
  });
});

describe('once SHEQ writes one, drivers get theirs', () => {
  it('uses the active template', async () => {
    findFirst.mockResolvedValue({
      id: 't1', name: 'Rainy season checks', kind: 'POST_TRIP', description: null,
      items: [
        { id: 'i1', code: 'WIPERS', section: 'Body', label: 'Wipers', critical: false, requiresNote: false, sortOrder: 0 },
        { id: 'i2', code: 'SERVICE_BRAKES', section: 'Brakes', label: 'Service brakes', critical: true, requiresNote: true, sortOrder: 1 },
      ],
    });
    const checklist = await resolveChecklist('company-1', 'POST_TRIP');
    expect(checklist.source).toBe('TEMPLATE');
    expect(checklist.templateId).toBe('t1');
    expect(checklist.items.map((i) => i.code)).toEqual(['WIPERS', 'SERVICE_BRAKES']);
    expect(checklist.items[1].requiresNote).toBe(true);
  });

  it('derives a code for items saved before codes existed', async () => {
    findFirst.mockResolvedValue({
      id: 't1', name: 'Old template', kind: 'POST_TRIP',
      items: [{ id: 'i1', code: null, label: 'Spare tyre & jack', critical: false, sortOrder: 0 }],
    });
    const checklist = await resolveChecklist('company-1', 'POST_TRIP');
    expect(checklist.items[0].code).toBe('SPARE_TYRE_JACK');
  });

  // An active template with every item switched off would hand drivers an
  // empty form and quietly stop grounding unsafe trucks.
  it('refuses to serve an empty template', async () => {
    findFirst.mockResolvedValue({ id: 't1', name: 'Emptied', kind: 'POST_TRIP', items: [] });
    const checklist = await resolveChecklist('company-1', 'POST_TRIP');
    expect(checklist.source).toBe('BUILT_IN');
  });

  it('falls back for an unknown kind rather than returning nothing', async () => {
    const checklist = await resolveChecklist('company-1', 'NONSENSE');
    expect(checklist.kind).toBe('POST_TRIP');
    expect(CHECKLIST_KINDS).toEqual(['PRE_TRIP', 'POST_TRIP']);
  });
});

describe('what SHEQ is allowed to save', () => {
  it('turns a question into a stable code', () => {
    expect(slugCode('Spare tyre & jack')).toBe('SPARE_TYRE_JACK');
    expect(slugCode('  Lights / indicators  ')).toBe('LIGHTS_INDICATORS');
  });

  it('keeps an explicit code over the derived one', () => {
    expect(prepareItems([{ label: 'Service brakes', code: 'SERVICE_BRAKES' }])[0].code).toBe('SERVICE_BRAKES');
  });

  // Codes match an answer back to its question, including on checklists
  // submitted before an edit. Two items sharing one makes that ambiguous.
  it('refuses two items that would share a code', () => {
    expect(() => prepareItems([{ label: 'Tyres' }, { label: 'TYRES' }])).toThrowError(/same code/i);
  });

  it('names the offending item so it can be found', () => {
    expect(() => prepareItems([{ label: 'Tyres' }, { label: 'tyres!' }])).toThrowError(/"tyres!"/);
  });

  it('refuses an empty checklist', () => {
    expect(() => prepareItems([])).toThrowError(/at least one item/i);
    expect(() => prepareItems(null)).toThrowError(/at least one item/i);
  });

  it('refuses an item with no question on it', () => {
    expect(() => prepareItems([{ label: '   ' }])).toThrowError(/needs a question/i);
  });

  it('refuses an unreasonably long checklist', () => {
    expect(() => prepareItems(Array.from({ length: 201 }, (_, i) => ({ label: `Item ${i}` })))).toThrowError(/200 items/);
  });

  it('numbers items by the order they were given, so dragging to reorder sticks', () => {
    const items = prepareItems([{ label: 'B' }, { label: 'A' }, { label: 'C' }]);
    expect(items.map((i) => [i.label, i.sortOrder])).toEqual([['B', 0], ['A', 1], ['C', 2]]);
  });

  it('defaults a missing section rather than leaving it blank', () => {
    expect(prepareItems([{ label: 'Wipers' }])[0].section).toBe('General');
  });

  it('carries critical and note-required through', () => {
    const [item] = prepareItems([{ label: 'Service brakes', critical: true, requiresNote: true }]);
    expect(item).toMatchObject({ critical: true, requiresNote: true, isActive: true });
  });
});
