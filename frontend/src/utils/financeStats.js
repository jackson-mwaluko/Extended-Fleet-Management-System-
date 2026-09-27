/*
 * Small, dependency-free statistics used by the Financials workspace.
 * Everything takes plain arrays of numbers so it can be unit-tested.
 */

const finite = (xs) => xs.map(Number).filter(Number.isFinite);

export function mean(xs) {
  const v = finite(xs);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}

export function quantile(xs, q) {
  const v = finite(xs).sort((a, b) => a - b);
  if (!v.length) return 0;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

export const median = (xs) => quantile(xs, 0.5);

export function stdDev(xs) {
  const v = finite(xs);
  if (v.length < 2) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / (v.length - 1));
}

export function summarize(xs) {
  const v = finite(xs);
  return {
    count: v.length, total: v.reduce((a, b) => a + b, 0), mean: mean(v), median: median(v), std: stdDev(v),
    min: v.length ? Math.min(...v) : 0, max: v.length ? Math.max(...v) : 0, q1: quantile(v, 0.25), q3: quantile(v, 0.75),
  };
}

/** Pearson correlation coefficient, or null when either side has no variance. */
export function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const x = xs.slice(0, n).map(Number);
  const y = ys.slice(0, n).map(Number);
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0; let sxx = 0; let syy = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (!sxx || !syy) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Ordinary least squares y = intercept + slope·x. */
export function linearRegression(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  const x = xs.slice(0, n).map(Number);
  const y = ys.slice(0, n).map(Number);
  const mx = mean(x);
  const my = mean(y);
  const sxx = x.reduce((t, v) => t + (v - mx) ** 2, 0);
  const slope = sxx ? x.reduce((t, v, i) => t + (v - mx) * (y[i] - my), 0) / sxx : 0;
  const intercept = my - slope * mx;
  const residuals = y.map((v, i) => v - (intercept + slope * x[i]));
  const sse = residuals.reduce((t, r) => t + r * r, 0);
  const sst = y.reduce((t, v) => t + (v - my) ** 2, 0);
  return { slope, intercept, r2: sst ? 1 - sse / sst : 0, sse, sxx, mx, n };
}

/**
 * Linear-trend forecast with an ~80% prediction interval (±1.28 standard
 * errors of prediction). Values never go below zero: money and trip counts
 * cannot be negative, and a falling trend should flatten rather than invert.
 */
export function forecastLinear(values, horizon = 3, { allowNegative = false } = {}) {
  const y = values.map(Number);
  const n = y.length;
  if (n < 3) return [];
  const x = y.map((_, i) => i);
  const { slope, intercept, sse, sxx, mx } = linearRegression(x, y);
  const se = Math.sqrt(sse / Math.max(1, n - 2));
  const clamp = (v) => (allowNegative ? v : Math.max(0, v));
  return Array.from({ length: horizon }, (_, h) => {
    const xi = n + h;
    const point = intercept + slope * xi;
    const spread = 1.28 * se * Math.sqrt(1 + 1 / n + (sxx ? ((xi - mx) ** 2) / sxx : 0));
    return { step: h + 1, value: clamp(point), low: clamp(point - spread), high: clamp(point + spread) };
  });
}

export const pctChange = (now, before) => (before ? ((now - before) / Math.abs(before)) * 100 : null);

export function correlationStrength(r) {
  if (r == null) return 'no measurable';
  const a = Math.abs(r);
  const dir = r >= 0 ? 'positive' : 'negative';
  if (a >= 0.7) return `strong ${dir}`;
  if (a >= 0.4) return `moderate ${dir}`;
  if (a >= 0.2) return `weak ${dir}`;
  return 'little or no';
}

/** Label for the month `offset` months after a `YYYY-MM` key. */
export function monthAfter(key, offset) {
  const [y, m] = String(key).split('-').map(Number);
  const d = new Date(y, (m - 1) + offset, 1);
  return {
    key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
    label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
  };
}
