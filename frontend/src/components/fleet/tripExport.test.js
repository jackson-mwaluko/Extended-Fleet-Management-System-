import { describe, expect, it } from 'vitest';
import { EXPORT_HEAD, exportRow, stamp, tripsCsv } from './tripExport.js';

const at = (d, h = 6) => new Date(2026, 10, d, h, 0).toISOString();
const col = (row, name) => row[EXPORT_HEAD.indexOf(name)];

describe('the trips export', () => {
  it('has a column for every step of the journey and the days each leg took', () => {
    const row = exportRow({
      number: 'TRP-1', tripKind: 'CARGO_MOVEMENT', status: 'OFFLOADED', allocationDate: at(1), loadedAt: at(2), actualDeparture: at(2, 18),
      borderArrivalAt: at(5, 18), borderExitAt: at(7, 18), offloadingSiteArrivalAt: at(10, 18), offloadedAt: at(11, 6),
    });
    expect(col(row, 'Type')).toBe('Cargo');
    expect(col(row, 'Loaded')).toBe(stamp(at(2)));
    expect(col(row, 'Border in')).toBe(stamp(at(5, 18)));
    expect(col(row, 'Days: loading')).toBe(1);
    expect(col(row, 'Days: waiting to depart')).toBe(0.5);
    expect(col(row, 'Days: to border')).toBe(3);
    expect(col(row, 'Days: at border')).toBe(2);
    expect(col(row, 'Days: to offloading')).toBe(3);
    expect(col(row, 'Days: offloading')).toBe(0.5);
    expect(col(row, 'Days: total')).toBe(10);
  });

  it('falls back to the loading and offloading records, and leaves a leg blank when a date is missing', () => {
    const row = exportRow({ number: 'TRP-2', status: 'LOADED', allocationDate: at(1), loadingRecords: [{ loadedAt: at(3) }] }, new Date(at(4)));
    expect(col(row, 'Loaded')).toBe(stamp(at(3)));
    expect(col(row, 'Journey started')).toBe('');
    expect(col(row, 'Days: to border')).toBe('');
    expect(col(row, 'Days: total')).toBe(3);
  });

  it('writes a CSV Excel opens with its characters intact', () => {
    const csv = tripsCsv([{ number: 'TRP-3', loadingPoint: 'ICD MBAGALA', offloadingPoint: 'NDOLA' }]);
    expect(csv.startsWith('﻿"Trip No."')).toBe(true);
    expect(csv).toContain('"ICD MBAGALA","NDOLA"');
  });
});
