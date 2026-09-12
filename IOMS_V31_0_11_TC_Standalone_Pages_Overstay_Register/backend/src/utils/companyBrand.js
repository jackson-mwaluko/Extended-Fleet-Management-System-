import prisma from '../config/prisma.js';

// Fallbacks so a company with no branding still produces a polished document.
// Defaults to the SSN Group letterhead colours (blue + gold).
export const DEFAULT_BRAND = {
  primary: '#0A3AA9',
  secondary: '#CC9006',
  accent: '#38BDF8',
};

const hex = (v, fallback) => {
  const s = String(v || '').trim().replace('#', '');
  return /^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s.toUpperCase() : fallback.replace('#', '');
};

/**
 * Loads a company plus a normalised brand + address block for documents.
 * Falls back to the first company when none is specified.
 */
export async function loadBrand(companyId) {
  const company = companyId
    ? await prisma.company.findUnique({ where: { id: companyId } })
    : await prisma.company.findFirst({ orderBy: { createdAt: 'asc' } });

  const brand = {
    primary: hex(company?.brandPrimary, DEFAULT_BRAND.primary),
    secondary: hex(company?.brandSecondary, DEFAULT_BRAND.secondary),
    accent: hex(company?.brandAccent, DEFAULT_BRAND.accent),
  };

  // The address block, in the order it should be printed.
  const addressLines = [
    company?.addressLine1,
    company?.addressLine2,
    company?.street,
    company?.poBox ? `P.O. Box ${company.poBox}` : null,
    [company?.city, company?.country].filter(Boolean).join(', ') || null,
    company?.telephone ? `Tel: ${company.telephone}` : null,
  ].filter(Boolean);

  const contactLine = [company?.email, company?.website].filter(Boolean).join('  ·  ');

  return { company, brand, addressLines, contactLine };
}

/** Fetch a logo URL into a Buffer for embedding in documents. */
export async function fetchLogo(url) {
  if (!url) return null;
  try {
    if (/^https?:\/\//i.test(url)) {
      const res = await fetch(url);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    }
    const fs = await import('fs');
    const path = await import('path');
    const m = url.match(/\/files\/([^/]+)\/([^/?#]+)/);
    if (!m) return null;
    const p = path.join(process.env.UPLOAD_DIR || 'uploads', m[1], m[2]);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  } catch { /* ignore */ }
  return null;
}
