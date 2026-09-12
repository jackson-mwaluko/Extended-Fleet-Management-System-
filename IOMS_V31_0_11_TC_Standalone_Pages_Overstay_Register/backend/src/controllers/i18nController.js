import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { LANGUAGES, DEFAULT_LANGUAGE, TRIP_STATUS_LABELS, DAILY_UPDATE_STATUS_LABELS, UI, effectiveLanguage } from '../config/i18n.js';

export { effectiveLanguage };

// GET /api/i18n/catalogue?lang=sw — the full label set for one language.
export const catalogue = asyncHandler(async (req, res) => {
  const lang = LANGUAGES.some((l) => l.code === req.query.lang) ? req.query.lang : DEFAULT_LANGUAGE;
  const pick = (dict) => Object.fromEntries(Object.entries(dict).map(([k, v]) => [k, v[lang] || v[DEFAULT_LANGUAGE] || k]));
  res.json({ success: true, data: { lang, languages: LANGUAGES, tripStatus: pick(TRIP_STATUS_LABELS), dailyStatus: pick(DAILY_UPDATE_STATUS_LABELS), ui: pick(UI) } });
});

// GET /api/i18n/preference
export const getPreference = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: { preferredLanguage: true, role: true, accountType: true } });
  res.json({ success: true, data: { preferredLanguage: user?.preferredLanguage || null, effective: effectiveLanguage(user) } });
});

// PUT /api/i18n/preference { lang } — persists across devices (stored on the user).
export const setPreference = asyncHandler(async (req, res) => {
  const lang = req.body.lang;
  if (!LANGUAGES.some((l) => l.code === lang)) throw ApiError.badRequest('Unsupported language');
  await prisma.user.update({ where: { id: req.user.id }, data: { preferredLanguage: lang } });
  res.json({ success: true, data: { preferredLanguage: lang } });
});
