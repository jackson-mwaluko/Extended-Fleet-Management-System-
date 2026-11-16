import { describe, expect, it } from 'vitest';
import { buildRiskMatrix } from '../src/services/sheq/riskMatrix.service.js';

describe('the open-risk matrix', () => {
  it('places a risk where it stands after its controls, not where it started', () => {
    const { cells, total } = buildRiskMatrix([
      { matrixSize: 5, likelihood: 4, impact: 5 },
      { matrixSize: 5, likelihood: 4, impact: 5, residualLikelihood: 2, residualImpact: 3 },
    ]);
    expect(total).toBe(2);
    expect(cells[4][3]).toBe(1); // impact 5, likelihood 4
    expect(cells[2][1]).toBe(1); // impact 3, likelihood 2
  });

  it('spreads a 3×3 assessment across the 5×5 grid, corner to corner', () => {
    const { cells } = buildRiskMatrix([
      { matrixSize: 3, likelihood: 1, impact: 1 },
      { matrixSize: 3, likelihood: 2, impact: 2 },
      { matrixSize: 3, likelihood: 3, impact: 3 },
    ]);
    expect(cells[0][0]).toBe(1);
    expect(cells[2][2]).toBe(1);
    expect(cells[4][4]).toBe(1);
  });

  it('keeps bad data on the grid and an empty register empty', () => {
    expect(buildRiskMatrix([{ matrixSize: 5, likelihood: 9, impact: 0 }]).cells[0][4]).toBe(1);
    const empty = buildRiskMatrix([]);
    expect(empty.total).toBe(0);
    expect(empty.cells.flat().every((n) => n === 0)).toBe(true);
  });
});
