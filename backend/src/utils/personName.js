/*
 * One way to write a driver's name: Title Case, single spaces, no stray dots.
 *
 *   "IDDI RASHID  MAHONDI."  -> "Iddi Rashid Mahondi"
 *   "selemani nondo"          -> "Selemani Nondo"
 *   "mary-jane o'neil"        -> "Mary-Jane O'Neil"
 *
 * Tidying first means "MUSSA YUSUFU HONDE." and "MUSSA YUSUFU HONDE" are the
 * same name, which is most of the near-duplicate drivers imports warn about.
 */
export function formatPersonName(value) {
  if (value == null) return value;
  const tidy = String(value)
    .replace(/[ \s]+/g, ' ')
    .trim()
    .replace(/^[\s.,;:_/\\-]+|[\s.,;:_/\\-]+$/g, '')
    .replace(/\s*,\s*/g, ' ')
    .replace(/ {2,}/g, ' ');
  if (!tidy) return tidy;
  return tidy.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
}

/** Fields that hold a driver's name, by model. `driverName` counts on any model. */
const DRIVER_NAME_FIELDS = {
  DriverProfile: new Set(['externalName', 'licenceName', 'operationalName']),
};
export const isDriverNameField = (model, key) => key === 'driverName' || !!DRIVER_NAME_FIELDS[model]?.has(key);
export const driverNameFieldsOf = (model, fields) => fields.filter((f) => isDriverNameField(model, f));
