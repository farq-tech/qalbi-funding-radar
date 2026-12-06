'use strict';
// Pure helpers shared by the server and the monitor. No I/O here so the rules
// can be unit-tested and reused consistently.

const RIYADH = 'Asia/Riyadh';
const AR_DIGITS = { '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9','۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9' };
const TRACKING_PARAMS = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_[a-z]+|_ga|_gl|igshid|ref_src|spm)$/i;

function text(value, max = 500) { return String(value ?? '').trim().slice(0, max); }

/** Calendar date (YYYY-MM-DD) in Riyadh for the given instant. */
function riyadhDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: RIYADH }).format(date);
}

function isRealDate(year, month, day) {
  year = Number(year); month = Number(month); day = Number(day);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

/** Accepts '' / null as "no date"; otherwise requires a real YYYY-MM-DD date. */
function validDate(value) {
  if (!value) return true;
  const date = String(value);
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return Boolean(match) && isRealDate(match[1], match[2], match[3]);
}

function isIsoDay(value) { return /^20\d{2}-\d{2}-\d{2}$/.test(String(value || '')) && validDate(value); }

/** A deadline is only "passed" if it is a real date strictly before today (Riyadh). */
function isPastDeadline(deadline, now = new Date()) {
  return isIsoDay(deadline) && String(deadline) < riyadhDate(now);
}

function daysUntil(day, now = new Date()) {
  if (!isIsoDay(day)) return null;
  const today = Date.parse(`${riyadhDate(now)}T12:00:00Z`);
  return Math.round((Date.parse(`${day}T12:00:00Z`) - today) / 86400000);
}

/** Team verification is valid for `maxDays` days; future timestamps are rejected. */
function isRecentVerification(value, maxDays = 7, now = Date.now()) {
  if (!value) return false;
  const timestamp = /^20\d{2}-\d{2}-\d{2}$/.test(String(value)) ? Date.parse(`${value}T12:00:00+03:00`) : Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= maxDays * 86400000;
}

function latinDigits(value) { return String(value ?? '').replace(/[٠-٩۰-۹]/g, d => AR_DIGITS[d]); }

/**
 * Normalises Arabic/Latin names for duplicate detection: removes diacritics,
 * tatweel, punctuation; unifies alef/yaa/taa-marbuta forms; lowercases.
 */
function normalizeName(value) {
  return latinDigits(String(value ?? ''))
    .normalize('NFKC')
    .replace(/[ً-ٰٟۖ-ۭ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLocaleLowerCase('ar')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonical key for a web URL used to detect duplicates: ignores scheme,
 * "www.", default ports, fragments, tracking parameters, parameter order,
 * trailing slashes and host case. Returns '' for invalid/non-web URLs.
 * mailto: links are canonicalised to the lower-cased address.
 */
function canonicalUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^mailto:/i.test(raw)) return `mailto:${raw.slice(7).split('?')[0].trim().toLowerCase()}`;
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (!['http:', 'https:'].includes(url.protocol)) return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const port = url.port && !['80', '443'].includes(url.port) ? `:${url.port}` : '';
  let pathname = url.pathname.replace(/\/{2,}/g, '/');
  try { pathname = decodeURI(pathname); } catch {}
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');
  if (/\/index\.(?:html?|php|aspx?)$/i.test(pathname)) pathname = pathname.replace(/\/index\.(?:html?|php|aspx?)$/i, '') || '/';
  const params = [...url.searchParams.entries()].filter(([key]) => !TRACKING_PARAMS.test(key)).sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = params.length ? `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}` : '';
  return `${host}${port}${pathname === '/' ? '' : pathname}${query}`;
}

function urlHost(value) {
  try { return new URL(String(value)).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

function validWebUrl(value) {
  if (!value) return true;
  try { return ['http:', 'https:'].includes(new URL(String(value)).protocol); } catch { return false; }
}
function validApplicationUrl(value) {
  if (!value) return true;
  if (validWebUrl(value)) return true;
  return /^mailto:[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}$/i.test(String(value).trim());
}

/**
 * Builds a field-limited update. With `existing`, only keys present in `body`
 * overwrite stored values (missing keys keep their value), so partial updates
 * never blank unrelated fields.
 */
function pickFields(body, fields, existing = null) {
  const out = {};
  for (const [key, max] of Object.entries(fields)) {
    if (existing && !Object.hasOwn(body || {}, key)) out[key] = existing[key] ?? '';
    else out[key] = text(body?.[key], max);
  }
  return out;
}

module.exports = {
  RIYADH, text, riyadhDate, isRealDate, validDate, isIsoDay, isPastDeadline, daysUntil,
  isRecentVerification, latinDigits, normalizeName, canonicalUrl, urlHost,
  validWebUrl, validApplicationUrl, pickFields,
};
