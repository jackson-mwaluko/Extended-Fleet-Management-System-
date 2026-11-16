import { describe, expect, it } from 'vitest';
import { brandPalette, mix } from './brand.js';

describe('brand palette', () => {
  it('builds every shade from the Settings brand colour', () => {
    const b = brandPalette('#0d9488');
    expect(b.main).toBe('#0d9488');
    expect(b.wash).not.toBe(b.main);
    expect(b.banner).toContain('#0d9488');
    expect(b.dark).toBe(mix('#0d9488', -0.16));
  });

  it('falls back to the default brand for a missing or broken colour', () => {
    expect(brandPalette(undefined).main).toBe('#6366f1');
    expect(brandPalette('not-a-colour').main).toBe('#6366f1');
  });

  it('mixes towards white and black', () => {
    expect(mix('#000000', 1)).toBe('#ffffff');
    expect(mix('#ffffff', -1)).toBe('#000000');
  });
});
