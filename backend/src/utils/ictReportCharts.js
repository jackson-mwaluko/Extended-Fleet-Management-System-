/** Chart configs + PNG rendering for ICT report exports (matches frontend Reports.jsx). */

const pretty = (s) => String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '_');

const STATUS_COLOR = {
  OPEN: '#3b82f6',
  ASSIGNED: '#8b5cf6',
  IN_PROGRESS: '#f59e0b',
  PENDING: '#06b6d4',
  RESOLVED: '#22c55e',
  CLOSED: '#64748b',
  CANCELLED: '#ef4444',
};

const PRIORITY_COLOR = {
  CRITICAL: '#dc2626',
  HIGH: '#f97316',
  MEDIUM: '#3b82f6',
  LOW: '#94a3b8',
};

const CATEGORY_COLORS = ['#6366f1', '#0ea5e9', '#14b8a6', '#f59e0b', '#ec4899', '#84cc16', '#8b5cf6', '#64748b'];
const ASSET_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#64748b', '#ec4899', '#84cc16', '#0ea5e9', '#8b5cf6'];

const baseOptions = {
  plugins: {
    legend: { display: false },
  },
  scales: {
    x: { grid: { display: false }, ticks: { font: { size: 10 } } },
    y: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#e2e8f0' } },
  },
};

export async function fetchChartPng(chartConfig, { width = 500, height = 280 } = {}) {
  const res = await fetch('https://quickchart.io/chart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chart: chartConfig,
      width,
      height,
      backgroundColor: '#ffffff',
      format: 'png',
      devicePixelRatio: 2,
    }),
  });
  if (!res.ok) throw new Error(`Chart render failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

function mapRows(rows) {
  return (rows || []).map((r, i) => ({
    raw: r.name,
    label: pretty(r.name),
    value: Number(r.value || 0),
    _i: i,
  }));
}

export function statusChartConfig(rows) {
  const data = mapRows(rows);
  return {
    type: 'bar',
    data: {
      labels: data.map((d) => d.label),
      datasets: [{
        data: data.map((d) => d.value),
        backgroundColor: data.map((d) => STATUS_COLOR[norm(d.raw)] || CATEGORY_COLORS[d._i % CATEGORY_COLORS.length]),
        borderRadius: 4,
        maxBarThickness: 42,
      }],
    },
    options: baseOptions,
  };
}

export function categoryChartConfig(rows) {
  const data = mapRows(rows);
  return {
    type: 'doughnut',
    data: {
      labels: data.map((d) => d.label),
      datasets: [{
        data: data.map((d) => d.value),
        backgroundColor: data.map((_, i) => CATEGORY_COLORS[i % CATEGORY_COLORS.length]),
        borderWidth: 0,
      }],
    },
    options: {
      plugins: {
        legend: { display: true, position: 'right', labels: { boxWidth: 10, font: { size: 10 } } },
      },
    },
  };
}

export function priorityChartConfig(rows) {
  const data = mapRows(rows);
  return {
    type: 'bar',
    data: {
      labels: data.map((d) => d.label),
      datasets: [{
        data: data.map((d) => d.value),
        backgroundColor: data.map((d) => PRIORITY_COLOR[norm(d.raw)] || '#64748b'),
        borderRadius: 4,
        maxBarThickness: 18,
      }],
    },
    options: {
      indexAxis: 'y',
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 } }, grid: { color: '#e2e8f0' } },
        y: { grid: { display: false }, ticks: { font: { size: 10 } } },
      },
    },
  };
}

export function assetsChartConfig(rows) {
  const data = mapRows(rows);
  return {
    type: 'bar',
    data: {
      labels: data.map((d) => d.label),
      datasets: [{
        data: data.map((d) => d.value),
        backgroundColor: data.map((_, i) => ASSET_COLORS[i % ASSET_COLORS.length]),
        borderRadius: 4,
        maxBarThickness: 36,
      }],
    },
    options: baseOptions,
  };
}

const CHART_SPECS = [
  { title: 'Issues by Status', key: 'ticketsByStatus', config: statusChartConfig },
  { title: 'Issues by Category', key: 'ticketsByCategory', config: categoryChartConfig },
  { title: 'Issues by Priority', key: 'ticketsByPriority', config: priorityChartConfig },
  { title: 'Assets by Type', key: 'assetsByType', config: assetsChartConfig },
];

/** Returns [{ title, buffer }] for each breakdown that has data. */
export async function buildIctReportChartImages(breakdowns, { width = 500, height = 260 } = {}) {
  const out = [];
  for (const spec of CHART_SPECS) {
    const rows = breakdowns?.[spec.key] || [];
    if (!rows.length) continue;
    try {
      const buffer = await fetchChartPng(spec.config(rows), { width, height });
      out.push({ title: spec.title, key: spec.key, buffer });
    } catch {
      /* skip failed chart — export still includes tables */
    }
  }
  return out;
}
