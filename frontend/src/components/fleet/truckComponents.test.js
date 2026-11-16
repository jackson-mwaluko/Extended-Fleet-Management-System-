import { describe, expect, it, vi } from 'vitest';
import {
  STATUS, TRUCK_COMPONENTS, applyComponentColours, codeFromMaterialName, componentByCode, healthSummary, hexToLinear,
} from './truckComponents.js';
import { partHistory } from './TruckComponentPanel.jsx';

vi.mock('@google/model-viewer', () => ({}));

/* A stand-in for model-viewer's material API, recording what was set. */
function fakeMaterial(name, { base = [0.2, 0.2, 0.2, 1], alphaMode = 'OPAQUE' } = {}) {
  const m = {
    name, base: [...base], emissive: [0, 0, 0], alphaMode,
    getAlphaMode: () => m.alphaMode,
    setAlphaMode: (v) => { m.alphaMode = v; },
    setEmissiveFactor: (v) => { m.emissive = [...v]; },
    get emissiveFactor() { return m.emissive; },
  };
  m.pbrMetallicRoughness = {
    get baseColorFactor() { return m.base; },
    setBaseColorFactor: (v) => { m.base = [...v]; },
  };
  return m;
}

describe('the parts of the truck', () => {
  it('knows all 33 parts of the model, each with its own materials and a marker', () => {
    expect(TRUCK_COMPONENTS).toHaveLength(33);
    for (const part of TRUCK_COMPONENTS) {
      expect(part.materials.length).toBeGreaterThan(0);
      expect(part.anchor).toHaveLength(3);
      expect(['Tractor', 'Trailer']).toContain(part.section);
    }
    expect(componentByCode('ENGINE')).toMatchObject({ name: 'Engine', hidden: true });
    expect(componentByCode('STEER_TYRE_LEFT')).toMatchObject({ name: 'Front Left Tyre', category: 'Tyre', hidden: false });
  });

  it('turns a clicked material into a part, and nothing else into one', () => {
    expect(codeFromMaterialName('CMP:STEER_TYRE_LEFT:0')).toBe('STEER_TYRE_LEFT');
    expect(codeFromMaterialName('CMP:NOT_A_PART:0')).toBeNull();
    expect(codeFromMaterialName('_vehicle_wheel_')).toBeNull();
    expect(codeFromMaterialName(undefined)).toBeNull();
  });

  it('converts the colours people see into the linear values glTF expects', () => {
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1]);
    expect(hexToLinear('#000000')).toEqual([0, 0, 0]);
    expect(hexToLinear('#d92d20')[0]).toBeCloseTo(0.693, 2);
  });
});

describe('colouring the truck by condition', () => {
  it('paints a part in trouble, glows the hidden ones, and restores the paint when fixed', () => {
    const tyre = fakeMaterial('CMP:STEER_TYRE_LEFT:0');
    const engine = fakeMaterial('CMP:ENGINE:0', { base: [1, 1, 1, 0], alphaMode: 'MASK' });
    const door = fakeMaterial('CMP:CABIN_DOOR_LEFT:0', { base: [0.9, 0.9, 0.9, 1] });
    const other = fakeMaterial('_vehicle_truc08');
    const viewer = { model: { materials: [tyre, engine, door, other] } };

    applyComponentColours(viewer, { STEER_TYRE_LEFT: { status: 'CRITICAL' }, ENGINE: { status: 'WARNING' } }, 'CABIN_DOOR_LEFT');
    expect(tyre.base.slice(0, 3)).toEqual(hexToLinear(STATUS.CRITICAL.hex));
    expect(engine.alphaMode).toBe('BLEND');
    expect(engine.base[3]).toBeGreaterThan(0);
    // The selected door has nothing wrong: it keeps its paint and only glows.
    expect(door.base).toEqual([0.9, 0.9, 0.9, 1]);
    expect(door.emissive.some((c) => c > 0)).toBe(true);
    expect(other.base).toEqual([0.2, 0.2, 0.2, 1]);

    applyComponentColours(viewer, { STEER_TYRE_LEFT: { status: 'GOOD' } }, null);
    expect(tyre.base).toEqual([0.2, 0.2, 0.2, 1]);
    expect(engine).toMatchObject({ alphaMode: 'MASK', base: [1, 1, 1, 0] });
    expect(door.emissive).toEqual([0, 0, 0]);
  });

  it('does nothing before the model is in', () => {
    expect(applyComponentColours({ model: null }, {})).toBe(0);
  });
});

describe('the health of a truck at a glance', () => {
  it('counts every part once and lists the ones in trouble, worst first', () => {
    const { counts, attention } = healthSummary({
      ENGINE: { status: 'WARNING' }, STEER_TYRE_LEFT: { status: 'CRITICAL' }, CABIN_DOOR_LEFT: { status: 'UNDER_REPAIR' }, HEADLIGHT_LEFT: { status: 'GOOD' },
    });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(33);
    expect(counts).toMatchObject({ CRITICAL: 1, WARNING: 1, UNDER_REPAIR: 1, GOOD: 1, NOT_INSPECTED: 29 });
    expect(attention.map((p) => p.code)).toEqual(['STEER_TYRE_LEFT', 'ENGINE', 'CABIN_DOOR_LEFT']);
  });
});

describe('the history of one part', () => {
  it('puts inspections, defects and the repairs that followed in one line, newest first', () => {
    const history = partHistory('ENGINE', {
      checks: [{ id: 'c1', componentCode: 'ENGINE', status: 'GOOD', at: '2026-10-01T00:00:00Z' }, { id: 'c2', componentCode: 'GEARBOX', status: 'GOOD', at: '2026-10-02T00:00:00Z' }],
      reports: [{ id: 'r1', componentCode: 'ENGINE', reportNumber: 'WS-1', status: 'IN_PROGRESS', severity: 'MINOR', createdAt: '2026-11-01T00:00:00Z', jobs: [{ id: 'j1', jobNumber: 'WJ-9', status: 'UNDER_REPAIR', createdAt: '2026-11-02T00:00:00Z' }] }],
    });
    expect(history.map((e) => e.kind)).toEqual(['JOB', 'REPORT', 'CHECK']);
    expect(history[1]).toMatchObject({ open: true, title: 'Defect reported · WS-1' });
  });
});

import { DEFAULT_TWIN, TWINS, camerasFor, twinByKey } from './truckComponents.js';

describe('the 3D models a truck can be drawn with', () => {
  it('has the standard model, and falls back to it for a truck set to a model the app does not have', () => {
    expect(TWINS.map((t) => t.key)).toContain('fleet-truck');
    expect(DEFAULT_TWIN).toMatchObject({ key: 'fleet-truck', src: 'models/fleet-truck.glb', plates: true });
    expect(twinByKey(null)).toBe(DEFAULT_TWIN);
    expect(twinByKey('a-model-since-removed')).toBe(DEFAULT_TWIN);
  });

  it('uses the tuned cameras where a model has them, and works them out from its size where not', () => {
    expect(camerasFor(DEFAULT_TWIN).views['3D'].orbit).toBe('32deg 76deg 22m');
    const rigid = { key: 'rigid', label: 'Rigid', components: [], byCode: new Map(), bounds: { min: [-1.2, 0, -4], max: [1.2, 3.4, 4] } };
    const cams = camerasFor(rigid);
    expect(cams.views.RIGHT.orbit).toBe('90deg 84deg 9m');
    expect(cams.views.FRONT.orbit).toBe('0deg 84deg 7.6m');
    expect(cams.closeUps).toEqual({});
  });

  it("reads each part through the model it belongs to", () => {
    const tanker = { key: 'tanker', components: [{ code: 'TANK_BARREL', name: 'Tank barrel' }], byCode: new Map([['TANK_BARREL', { code: 'TANK_BARREL', name: 'Tank barrel' }]]) };
    expect(codeFromMaterialName('CMP:TANK_BARREL:0', tanker)).toBe('TANK_BARREL');
    expect(codeFromMaterialName('CMP:TANK_BARREL:0')).toBeNull(); // not a part of the standard truck
    expect(componentByCode('TANK_BARREL', tanker).name).toBe('Tank barrel');
    expect(healthSummary({ TANK_BARREL: { status: 'CRITICAL' } }, tanker).counts.CRITICAL).toBe(1);
  });
});

describe('post-trip checklist answers in a part history', () => {
  it('says the answer came from the checklist, and whether the workshop has repaired it', () => {
    const [event] = partHistory('ENGINE', { checks: [{ id: 'pt', componentCode: 'ENGINE', status: 'WARNING', source: 'POST_TRIP', notes: 'Oil leaks', at: '2026-11-11', workshopJobId: 'j1', workshopJobStatus: 'RELEASED' }] });
    expect(event).toMatchObject({ title: 'Post-trip checklist · Needs attention · sent to the workshop, repaired', detail: 'Oil leaks', by: null });
  });
});
