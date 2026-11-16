/*
 * The open-risk matrix on the SHEQ dashboard.
 *
 * Each open risk assessment is placed where it stands today: at its residual
 * likelihood and impact once additional controls have been scored, otherwise
 * at its initial ones. Assessments made on a 3×3 matrix are spread onto the
 * 5×5 grid (1 → 1, 2 → 3, 3 → 5) so both kinds share one picture and the
 * worst corner stays the worst corner.
 */

const SIZE = 5;
const clamp = (n) => Math.min(SIZE, Math.max(1, Math.round(Number(n) || 1)));
const toFive = (value, matrixSize) => (Number(matrixSize) === 3 ? clamp((Number(value) - 1) * 2 + 1) : clamp(value));

/**
 * @returns {{ total: number, cells: number[][] }} cells[impact - 1][likelihood - 1]
 */
export function buildRiskMatrix(assessments = []) {
  const cells = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
  let total = 0;
  for (const a of assessments) {
    const residual = a.residualLikelihood != null && a.residualImpact != null;
    const likelihood = toFive(residual ? a.residualLikelihood : a.likelihood, a.matrixSize);
    const impact = toFive(residual ? a.residualImpact : a.impact, a.matrixSize);
    cells[impact - 1][likelihood - 1]++;
    total++;
  }
  return { total, cells };
}

export default { buildRiskMatrix };
