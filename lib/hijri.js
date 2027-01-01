'use strict';
/**
 * Hijri dates written in an announcement, turned into Gregorian ones by the Umm al-Qura calendar (the official one in
 * Saudi Arabia, carried by Node itself). Used only where the source gives no Gregorian date; a Gregorian date the
 * source states always wins. The moon sighting can move a month by a day, so every converted date keeps its source text.
 */
const { latinDigits } = require('./core');

const MONTHS = ['(?:ال)?محرّ?م(?:\\s+الحرام)?', 'صفر', 'ربيع\\s+(?:ال)?[أا]ول', 'ربيع\\s+(?:ال)?(?:[آأا]خر|ثاني)', 'جماد[ىيا]?\\s+(?:ال)?[أا]ول[ىي]?', 'جماد[ىيا]?\\s+(?:ال)?(?:[آأا]خر[ةه]?|ثاني[ةه]?)',
  'رجب', 'شعبان', 'رمضان(?:\\s+المبارك)?', 'شوّ?ال', 'ذ[وي]\\s+القعد[ةه]', 'ذ[وي]\\s+الحج[ةه]'];
/** Any Hijri month name, for a date without a year. */
const MONTH_NAME = MONTHS.join('|');
const ERA = '(?:\\s*(?:هجري[ةا]?|هـ+|ه(?!\\p{L})))?';
const NAMED = new RegExp(`(?<!\\d)(?:(\\d{1,2})\\s*(?:إلى|الى|حتى|[-–—])\\s*)?(\\d{1,2})\\s*(?:من\\s+)?(?:شهر\\s+)?(${MONTH_NAME})\\s*[,،]?\\s*(?:(?:من\\s+)?(?:ال)?(?:عام|سنة)\\s+)?(14\\d{2})(?!\\d)${ERA}`, 'gu');
const NUMERIC = new RegExp(`(?<!\\d)(?:(14\\d{2})\\s*([-/.])\\s*(\\d{1,2})\\s*\\2\\s*(\\d{1,2})|(\\d{1,2})\\s*([-/.])\\s*(\\d{1,2})\\s*\\6\\s*(14\\d{2}))(?!\\d)${ERA}`, 'gu');
const MONTH_TESTS = MONTHS.map(m => new RegExp(`^(?:${m})$`, 'u'));

// The same day in both calendars («20/06/1448هـ الموافق 30/11/2026م»): the Gregorian one is the source's own word.
const GREGORIAN = '(?:20\\d{2}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*20\\d{2}|\\d{1,2}\\s*(?:يناير|فبراير|مارس|[أاإ]بريل|مايو|يونيو|يوليو|[أا]غسطس|سبتمبر|[أا]كتوبر|نوفمبر|ديسمبر)\\s*[,،]?\\s*20\\d{2})';
const LINK = '(?:[\\s()|/–—-]*|[\\s()،,:|/–—-]*(?:ال)?موافق[ةه]?(?:ل[ـ]*(?=\\s)|[\\s:،,()]|ل?يوم|ال(?:[أا]حد|[إا]ثنين|ثلاثاء|[أا]ربعاء|خميس|جمعة|سبت))*)';
const TWIN_AFTER = new RegExp(`^(${LINK})${GREGORIAN}`, 'u'), TWIN_BEFORE = new RegExp(`${GREGORIAN}\\s*م?(?:يلادي[ةا]?)?${LINK}$`, 'u');

const umAlQura = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
/** '' when the day does not exist, such as the 30th of a month of 29 days. */
function toGregorian(year, month, day) {
  if (!(year >= 1400 && year <= 1499 && month >= 1 && month <= 12 && day >= 1 && day <= 30)) return '';
  // The arithmetic calendar lands within a few days; Umm al-Qura itself picks the day.
  const near = Math.floor((11 * year + 3) / 30) + 354 * year + 30 * month - Math.floor((month - 1) / 2) + day - 492533;
  for (let n = near - 4; n <= near + 4; n++) {
    const parts = Object.fromEntries(umAlQura.formatToParts(n * 86400000).map(p => [p.type, p.value]));
    if (Number(parts.year) === year && Number(parts.month) === month && Number(parts.day) === day) return new Date(n * 86400000).toISOString().slice(0, 10);
  }
  return '';
}

/**
 * The text with its Hijri dates written as Gregorian ones, and `from`: each converted day → the words it came from.
 * A Hijri date beside its Gregorian twin is dropped; one that cannot exist is left as written.
 */
function convertHijri(text) {
  const value = latinDigits(String(text ?? '')), from = new Map(), found = [];
  for (const m of value.matchAll(NAMED)) {
    const month = MONTH_TESTS.findIndex(t => t.test(m[3])) + 1;
    found.push({ m, year: m[4], days: [m[1], m[2]].filter(Boolean).map(d => [month, d]), label: d => `${d} ${m[3].replace(/\s+/g, ' ')} ${m[4]}هـ` });
  }
  for (const m of value.matchAll(NUMERIC)) {
    let [year, month, day] = m[1] ? [m[1], m[3], m[4]] : [m[8], m[7], m[5]];
    if (Number(month) > 12) [month, day] = [day, month];
    found.push({ m, year, days: [[month, day]], label: () => `${day}/${month}/${year}هـ` });
  }
  let out = '', at = 0;
  for (const { m, year, days, label } of found.sort((a, b) => a.m.index - b.m.index)) {
    if (m.index < at) continue;
    const end = m.index + m[0].length, after = value.slice(end, end + 80).match(TWIN_AFTER);
    if (after || TWIN_BEFORE.test(value.slice(Math.max(0, m.index - 80), m.index))) { out += `${value.slice(at, m.index)} `; at = end + (after ? after[1].length : 0); continue; }
    const dates = days.map(([month, day]) => { const iso = toGregorian(Number(year), Number(month), Number(day)); if (iso) from.set(iso, label(Number(day))); return iso; });
    if (!dates.at(-1)) continue;
    out += `${value.slice(at, m.index)} ${dates.filter(Boolean).join(' إلى ')} `; at = end;
  }
  return { text: out + value.slice(at), from };
}

module.exports = { MONTH_NAME, toGregorian, convertHijri };
