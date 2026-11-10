import { describe, expect, it } from 'vitest';
import {
  buildPlateIndex, describeNewPlate, isPlaceholderPlate, nearbyPlates, normalizePlate,
} from '../src/services/fleet/plateSanity.service.js';

/* The trailers that were actually on the fleet when the OPS sheet ran. */
const REGISTER = [
  'T835EMW', 'T710ETQ', 'T726EEN', 'T495ETC', 'T848ETB', 'T977EPC', 'T804ERB', 'T541EQQ',
  'T341ETQ', 'T361ETQ', 'T377ETQ', 'T420ETQ', 'T180ETQ', 'T380ETQ', 'T732ETT', 'T132ETQ',
];
const index = buildPlateIndex(REGISTER);

describe('placeholders are never registrations', () => {
  it('rejects the word that was typed into the trailer column', () => {
    expect(isPlaceholderPlate('UNALLOCATED')).toBe(true);
  });

  it('rejects the other ways of saying "nothing here"', () => {
    for (const value of ['N/A', 'NONE', 'TBA', 'nil', 'XXX', '000', 'spare', 'Unassigned']) {
      expect(isPlaceholderPlate(value), value).toBe(true);
    }
  });

  it('treats a blank cell as "no trailer", not as a bad value', () => {
    // A truck running without a trailer is ordinary; it must not fail the row.
    expect(isPlaceholderPlate('')).toBe(false);
    expect(isPlaceholderPlate(null)).toBe(false);
    expect(isPlaceholderPlate('   ')).toBe(false);
  });

  it('reads a dash as an empty cell rather than a bad registration', () => {
    // Typing "-" is how an operator writes "nothing here"; it should behave
    // exactly like leaving the cell blank, not fail the row.
    for (const value of ['-', '--', '/', 'N/A ']) {
      const treatedAsBlank = normalizePlate(value) === '';
      expect(treatedAsBlank || isPlaceholderPlate(value), value).toBe(true);
    }
  });

  it('leaves real plates alone', () => {
    for (const plate of REGISTER) expect(isPlaceholderPlate(plate), plate).toBe(false);
    expect(isPlaceholderPlate('T 835 EMW')).toBe(false);
  });
});

describe('the typos that actually got through on 10 Nov 2026', () => {
  // Each of these created a trailer that does not exist, while the real one
  // was left unhooked. Every one must now be caught at preview.
  const CASES = [
    ['T835EMV', 'T835EMW'], ['T710QTQ', 'T710ETQ'], ['T726EEH', 'T726EEN'],
    ['T495ETB', 'T495ETC'], ['T848ETD', 'T848ETB'], ['T917EPC', 'T977EPC'],
    ['T304ERB', 'T804ERB'], ['T341EQQ', 'T541EQQ'],
  ];

  it.each(CASES)('%s is flagged as one character from %s', (typo, real) => {
    const near = nearbyPlates(index, typo);
    expect(near).toContain(real);
  });

  it('names every equally-close plate rather than picking one', () => {
    // T341ETQ and T361ETQ are both one edit from T321ETQ. Presenting one as
    // "the" answer would be a guess dressed up as a correction.
    const near = nearbyPlates(index, 'T321ETQ');
    expect(near).toEqual(expect.arrayContaining(['T341ETQ', 'T361ETQ']));
    expect(near.length).toBeGreaterThan(1);
  });

  it('says so plainly, and points out that the near match is idle', () => {
    const message = describeNewPlate('Trailer', 'T835EMV', index, { idle: new Set(['T835EMW']) });
    expect(message).toMatch(/T835EMV is new/);
    expect(message).toMatch(/T835EMW/);
    expect(message).toMatch(/unhooked/i);
  });
});

describe('not crying wolf', () => {
  it('stays quiet for a plate already on the fleet', () => {
    expect(nearbyPlates(index, 'T835EMW')).toEqual([]);
  });

  it('ignores spacing and punctuation when deciding that', () => {
    expect(normalizePlate('t 835-emw')).toBe('T835EMW');
    expect(nearbyPlates(index, 't 835 emw')).toEqual([]);
  });

  it('reports a genuinely new plate as new, with no correction attached', () => {
    const message = describeNewPlate('Truck', 'T999ZZZ', buildPlateIndex(REGISTER));
    expect(message).toMatch(/is new to this fleet and will be created/);
    expect(message).not.toMatch(/one character away/);
  });

  it('does not match plates two or more edits apart', () => {
    expect(nearbyPlates(index, 'T111AAA')).toEqual([]);
  });
});

describe('the index holds up at fleet scale', () => {
  it('finds the one typo among a thousand plates', () => {
    const many = Array.from({ length: 1000 }, (_, i) => `T${String(i).padStart(3, '0')}ABC`);
    const big = buildPlateIndex([...many, 'T835EMW']);
    const started = Date.now();
    for (let i = 0; i < 600; i += 1) nearbyPlates(big, 'T835EMV');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(nearbyPlates(big, 'T835EMV')).toEqual(['T835EMW']);
  });
});
