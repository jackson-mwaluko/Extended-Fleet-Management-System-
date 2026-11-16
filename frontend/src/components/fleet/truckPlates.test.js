import { describe, expect, it, vi } from 'vitest';
import { TRUCK_PLATES, drawPlate, formatPlate, paintTruckPlates } from './truckPlates.js';

/* jsdom has no canvas; a recording stand-in is enough to see what is written. */
function fakeDoc() {
  const written = [];
  const ctx = new Proxy({ measureText: (text) => ({ width: String(text).length * 10 }), fillText: (text) => written.push(text) }, {
    get: (target, key) => (key in target ? target[key] : () => {}),
    set: (target, key, value) => { target[key] = value; return true; },
  });
  const doc = {
    written,
    createElement: () => ({ getContext: () => ctx, toDataURL: () => `data:image/png;base64,${written.length}` }),
  };
  return doc;
}

function fakeViewer(materials = TRUCK_PLATES.map((p) => p.material)) {
  const slots = {};
  for (const name of materials) slots[name] = { setTexture: vi.fn() };
  return {
    slots,
    createTexture: vi.fn(async (url) => ({ url })),
    model: { getMaterialByName: (name) => (slots[name] ? { pbrMetallicRoughness: { baseColorTexture: slots[name] } } : null) },
  };
}

describe('a registration, the way the plate shows it', () => {
  it('spaces a Tanzanian number into its three parts', () => {
    expect(formatPlate('T101EPN')).toBe('T 101 EPN');
    expect(formatPlate('t 795 epu')).toBe('T 795 EPU');
  });
  it('leaves any other number as written, tidied', () => {
    expect(formatPlate(' kcb  123x ')).toBe('KCB 123X');
    expect(formatPlate(null)).toBe('');
  });
});

describe('painting the plates', () => {
  it('puts the truck number on the front and doors, the trailer number on the rear and sides', async () => {
    const doc = fakeDoc();
    const viewer = fakeViewer();
    const painted = await paintTruckPlates(viewer, { truck: 'T101EPN', trailer: 'T795EPU' }, doc);
    expect(painted).toBe(6);
    for (const slot of Object.values(viewer.slots)) expect(slot.setTexture).toHaveBeenCalledTimes(1);
    expect(doc.written.filter((t) => t === 'T 101 EPN')).toHaveLength(3);
    expect(doc.written.filter((t) => t === 'T 795 EPU')).toHaveLength(3);
  });

  it('says "no trailer" only when it is known there is none, and leaves it blank while unknown', async () => {
    const none = fakeDoc();
    await paintTruckPlates(fakeViewer(), { truck: 'T101EPN', trailer: null }, none);
    expect(none.written).toContain('NO TRAILER');
    const unknown = fakeDoc();
    await paintTruckPlates(fakeViewer(), { truck: 'T101EPN', trailer: undefined }, unknown);
    expect(unknown.written).not.toContain('NO TRAILER');
    expect(unknown.written).toContain('—');
  });

  it('skips surfaces an older model does not have, and does nothing before the model loads', async () => {
    expect(await paintTruckPlates(fakeViewer(['Plate_Truck_Front']), { truck: 'T101EPN' }, fakeDoc())).toBe(1);
    expect(await paintTruckPlates({ model: null, createTexture: vi.fn() }, { truck: 'T101EPN' }, fakeDoc())).toBe(0);
  });

  it('labels the trailer board as the trailer', () => {
    const doc = fakeDoc();
    drawPlate({ kind: 'board' }, 'T 795 EPU', doc);
    expect(doc.written).toEqual(['TRAILER', 'T 795 EPU']);
  });
});
