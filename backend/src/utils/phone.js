/*
 * One way to write a phone number: +255 XXX XXX XXX.
 *
 * 0712345678, 712345678, 255712345678, +255 712-345-678 and 00255712345678
 * are all the same Tanzanian number and are stored as "+255 712 345 678".
 * A number from another country (+260 977…) or anything that is not a phone
 * number is left as typed (trimmed), so nothing is ever mangled.
 */

const TZ = '255';

/** Digits of a Tanzanian number as 255XXXXXXXXX, or null when it is not one. */
export function tzPhoneDigits(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^0\d{9}$/.test(digits)) digits = TZ + digits.slice(1);
  else if (/^[67]\d{8}$/.test(digits)) digits = TZ + digits;
  return /^255\d{9}$/.test(digits) ? digits : null;
}

/** "+255 712 345 678" for a Tanzanian number; anything else trimmed, as typed. */
export function formatPhone(value) {
  if (value == null) return value;
  const text = String(value).trim();
  if (!text) return text;
  const digits = tzPhoneDigits(text);
  if (!digits) return text;
  return `+${TZ} ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9, 12)}`;
}

/**
 * Every way the same number may already be stored (records saved before this
 * format existed), for lookups that must still find them.
 */
export function phoneVariants(value) {
  const text = String(value ?? '').trim();
  const digits = tzPhoneDigits(text);
  if (!digits) return text ? [text] : [];
  const local = digits.slice(3);
  return [...new Set([
    text, formatPhone(text), `+${digits}`, digits, `0${local}`, local,
    `+${TZ} ${local}`, `0${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`,
    `${TZ} ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`,
  ])];
}

/** Field names that hold a phone number: phone, personalPhone, driverPhone, telephone… */
export const isPhoneField = (key) => /^(phone|telephone|mobile)$/i.test(key) || /(Phone|Telephone|Mobile)$/.test(key);
