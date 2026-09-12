import { describe, it, expect } from 'vitest';
import { parseCsv } from '../utils/csv.js';

describe('parseCsv', () => {
  it('parses a simple table into objects keyed by header', () => {
    const rows = parseCsv('serialNumber,name,type\nDL5440-1,Dell Latitude,LAPTOP');
    expect(rows).toEqual([{ serialNumber: 'DL5440-1', name: 'Dell Latitude', type: 'LAPTOP' }]);
  });

  it('handles quoted fields containing commas', () => {
    const rows = parseCsv('name,note\n"Smith, John","Has, commas"');
    expect(rows[0]).toEqual({ name: 'Smith, John', note: 'Has, commas' });
  });

  it('handles escaped double quotes', () => {
    const rows = parseCsv('name\n"He said ""hi"""');
    expect(rows[0].name).toBe('He said "hi"');
  });

  it('ignores a trailing newline without producing an empty row', () => {
    const rows = parseCsv('a,b\n1,2\n');
    expect(rows).toHaveLength(1);
  });

  it('returns an empty array for empty input', () => {
    expect(parseCsv('')).toEqual([]);
  });
});
