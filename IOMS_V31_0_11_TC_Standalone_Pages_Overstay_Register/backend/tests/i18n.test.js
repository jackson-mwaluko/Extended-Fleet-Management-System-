import { describe, it, expect } from 'vitest';
import { TRIP_STATUS_LABELS, UI, translate, tripStatusLabel, LANGUAGES, DEFAULT_LANGUAGE, DRIVER_DEFAULT_LANGUAGE } from '../src/config/i18n.js';
import { effectiveLanguage } from '../src/config/i18n.js';

describe('i18n catalogue integrity', () => {
  it('offers English and Kiswahili', () => {
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual(['en', 'sw']);
  });
  it('every trip status has both en and sw labels', () => {
    for (const [code, v] of Object.entries(TRIP_STATUS_LABELS)) {
      expect(v.en, `${code}.en`).toBeTruthy();
      expect(v.sw, `${code}.sw`).toBeTruthy();
    }
  });
  it('every UI string has both en and sw labels', () => {
    for (const [key, v] of Object.entries(UI)) {
      expect(v.en, `${key}.en`).toBeTruthy();
      expect(v.sw, `${key}.sw`).toBeTruthy();
    }
  });
  it('translates status codes to the requested language', () => {
    expect(tripStatusLabel('IN_TRANSIT', 'en')).toBe('In Transit');
    expect(tripStatusLabel('IN_TRANSIT', 'sw')).toBe('Safarini');
    expect(tripStatusLabel('DELIVERED', 'sw')).toBe('Imewasilishwa');
  });
  it('falls back to English then to the code for unknown keys/langs', () => {
    expect(tripStatusLabel('IN_TRANSIT', 'fr')).toBe('In Transit'); // unknown lang → en
    expect(translate(UI, 'nonexistent.key', 'sw')).toBe('nonexistent.key'); // unknown key → code
  });
});

describe('effective language resolution', () => {
  it('honours an explicit valid preference', () => {
    expect(effectiveLanguage({ preferredLanguage: 'sw' })).toBe('sw');
    expect(effectiveLanguage({ preferredLanguage: 'en', role: 'DRIVER' })).toBe('en');
  });
  it('drivers default to Kiswahili when no preference set', () => {
    expect(effectiveLanguage({ role: 'DRIVER' })).toBe(DRIVER_DEFAULT_LANGUAGE);
    expect(effectiveLanguage({ role: 'DRIVER' })).toBe('sw');
  });
  it('non-drivers default to the system language', () => {
    expect(effectiveLanguage({ role: 'HR_MANAGER' })).toBe(DEFAULT_LANGUAGE);
    expect(effectiveLanguage({})).toBe('en');
  });
  it('ignores an invalid stored preference', () => {
    expect(effectiveLanguage({ preferredLanguage: 'zz' })).toBe('en');
  });
});
