/*
 * Default category artwork. Each entry is a self-contained SVG (as a string)
 * used two ways:
 *   1. As a small inline icon in lists/cards.
 *   2. As the FULL fallback image when an asset has no uploaded photo — so the
 *      public QR page and detail views always show something meaningful.
 *
 * Keys match the `icon` field seeded on AssetCategory. `iconFor(name)` also
 * resolves loosely by category name so newly-added categories still map to a
 * sensible default where possible.
 */

const S = (inner, vb = '0 0 96 96') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

export const CATEGORY_SVGS = {
  laptop: S('<rect x="16" y="22" width="64" height="42" rx="4"/><path d="M8 74h80l-6-10H14z"/><path d="M40 64h16"/>'),
  desktop: S('<rect x="20" y="16" width="56" height="40" rx="3"/><path d="M40 56v10M56 56v10M34 74h28"/><path d="M28 24h28"/>'),
  chair: S('<path d="M30 14h30a4 4 0 0 1 4 4v26H26V18a4 4 0 0 1 4-4z"/><path d="M22 44h52l-4 18H26z"/><path d="M30 62v20M66 62v20"/>'),
  table: S('<path d="M12 34h72"/><path d="M18 34v48M78 34v48M18 46h60"/>'),
  cabinet: S('<rect x="24" y="12" width="48" height="72" rx="3"/><path d="M24 48h48"/><path d="M44 30v8M44 60v8"/>'),
  ups: S('<rect x="26" y="14" width="44" height="68" rx="4"/><path d="M48 30l-8 18h16l-8 18" stroke-width="4"/>'),
  printer: S('<path d="M26 38V16h44v22"/><rect x="16" y="38" width="64" height="30" rx="4"/><path d="M30 68v14h36V68"/><circle cx="68" cy="50" r="2.5" fill="currentColor"/>'),
  router: S('<rect x="16" y="48" width="64" height="26" rx="6"/><path d="M48 48V30"/><path d="M36 22a16 16 0 0 1 24 0M42 30a8 8 0 0 1 12 0"/><path d="M30 61h.1M42 61h.1"/>'),
  switch: S('<rect x="12" y="36" width="72" height="24" rx="4"/><path d="M24 48h6M36 48h6M48 48h6M60 48h6"/>'),
  rj45: S('<path d="M34 20h28v30l-6 26H40l-6-26z"/><path d="M40 20v-6h16v6"/><path d="M40 50h.1M48 50h.1M56 50h.1"/>'),
  mobile: S('<rect x="32" y="10" width="32" height="76" rx="6"/><path d="M44 76h8"/>'),
  cctv: S('<path d="M14 30l52-12 6 20-52 12z"/><path d="M20 50l6 14"/><circle cx="60" cy="30" r="4" fill="currentColor"/><path d="M66 40l14 6v14"/>'),
  pool: S('<circle cx="34" cy="30" r="10"/><circle cx="62" cy="30" r="10"/><path d="M16 74c0-12 8-20 18-20s18 8 18 20M44 74c0-12 8-20 18-20s18 8 18 20"/>'),
  network: S('<circle cx="48" cy="20" r="8"/><circle cx="22" cy="70" r="8"/><circle cx="74" cy="70" r="8"/><path d="M48 28v18M44 46 26 62M52 46l18 16"/>'),
  electronics: S('<rect x="24" y="24" width="48" height="48" rx="4"/><path d="M40 24v-8M56 24v-8M40 80v-8M56 80v-8M24 40h-8M24 56h-8M80 40h-8M80 56h-8"/><rect x="40" y="40" width="16" height="16" rx="2"/>'),
  furniture: S('<path d="M20 44V28a6 6 0 0 1 6-6h44a6 6 0 0 1 6 6v16"/><path d="M14 44h68v22H14z"/><path d="M20 66v14M76 66v14"/>'),
  other: S('<rect x="18" y="26" width="60" height="44" rx="5"/><path d="M48 40v4M48 52h.1"/>'),
};

// Loose name → key resolver for categories that don't carry an explicit icon.
const NAME_HINTS = [
  [/laptop/i, 'laptop'], [/desktop|pc\b|computer/i, 'desktop'], [/chair/i, 'chair'],
  [/table|desk/i, 'table'], [/cabinet|drawer|storage/i, 'cabinet'], [/ups|battery/i, 'ups'],
  [/printer|scanner/i, 'printer'], [/router|gateway|modem/i, 'router'], [/switch/i, 'switch'],
  [/rj45|cable|patch/i, 'rj45'], [/mobile|phone|tablet/i, 'mobile'], [/cctv|camera|surveil/i, 'cctv'],
  [/pool/i, 'pool'], [/network/i, 'network'], [/electronic/i, 'electronics'], [/furniture/i, 'furniture'],
];

export function iconKeyFor(category) {
  if (!category) return 'other';
  const key = (category.icon || '').toLowerCase();
  if (CATEGORY_SVGS[key]) return key;
  const name = category.name || '';
  const hit = NAME_HINTS.find(([re]) => re.test(name));
  return hit ? hit[1] : 'other';
}

export function svgFor(category) {
  return CATEGORY_SVGS[iconKeyFor(category)] || CATEGORY_SVGS.other;
}

// A ready-to-use data URI for <img src> fallbacks (tinted via `color`).
export function svgDataUri(category, color = '#6366f1') {
  const svg = svgFor(category).replace('stroke="currentColor"', `stroke="${color}"`).replace(/fill="currentColor"/g, `fill="${color}"`);
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// A default "building" mark for companies without a logo.
export const COMPANY_SVG = S('<path d="M20 84V26a4 4 0 0 1 4-4h24a4 4 0 0 1 4 4v58"/><path d="M52 84V44a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v40"/><path d="M14 84h68"/><path d="M30 34h6M30 46h6M30 58h6M30 70h6M62 52h6M62 64h6"/>');

export function companySvg(color = '#6366f1') {
  return COMPANY_SVG.replace('stroke="currentColor"', `stroke="${color}"`).replace(/fill="currentColor"/g, `fill="${color}"`);
}
