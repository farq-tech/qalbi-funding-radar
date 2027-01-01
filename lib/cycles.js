'use strict';
/**
 * The log of grant rounds: who opened, from when to when, for what, and where to apply. It starts from the public
 * announcements of almonasib.sa (December 2026) and grows from the daily check of that page and the team's own entries.
 * The announcement is a lead: the funder's own site or portal decides. The next round is a forecast from past ones.
 */
const { normalizeName, latinDigits, isRealDate, urlHost } = require('./core');
const SEED = require('./cycles-seed.json');

const SEED_AT = '2026-12-28T00:00:00+03:00'; // when the seed was read; a later edit of a page is read again
const SITEMAP = 'https://almonasib.sa/sitemap.xml';
const LIST_PATH = '/صفحة-إعلانات-الجهات-المانحة/';
const PER_RUN = 15;
const HEALTH = /صح[يةه]|الصح|طبي|علاج|عمليات جراح|العمليات الجراح|غسيل/;
const HIJRI = /رمضان|الحج|تفطير|إفطار/;
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const DAY = 86400000;
const isDay = v => /^20\d{2}-\d{2}-\d{2}$/.test(String(v || ''));
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
const decode = s => String(s).replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// The page escapes some entities twice («&amp;nbsp;»).
const plain = html => decode(decode(String(html || '').replace(/<[^>]+>/g, ' '))).replace(/[\u2066-\u2069\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();

/** Announcement pages in the public sitemap: number, address, last edit. */
function parseSitemap(xml) {
  return [...String(xml).matchAll(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)].flatMap(([, loc, rest]) => {
    let path; try { const u = new URL(decode(loc)); if (u.hostname !== 'almonasib.sa') return []; path = decodeURIComponent(u.pathname); } catch { return []; }
    const id = path.startsWith(LIST_PATH) && path.slice(LIST_PATH.length);
    return /^\d+$/.test(id || '') ? [{ id, url: decode(loc), editedAt: rest.match(/<lastmod>([^<]+)</)?.[1] || '' }] : [];
  });
}
/** Pages to read now: new ones, ones edited since they were read, and rounds of the seed still open. Newest first. */
function due(pages, stored, today) {
  const seed = new Map(SEED.map(r => [r.id, r]));
  return pages.filter(p => {
    const known = stored[p.id];
    if (!known && !seed.has(p.id)) return true;
    if (!known && seed.get(p.id).to >= today) return true;
    return Date.parse(p.editedAt) > Date.parse(known?.checkedAt || SEED_AT);
  }).sort((a, b) => b.id - a.id).slice(0, PER_RUN);
}
function dayAfter(label, text) {
  const m = latinDigits(text).match(new RegExp(`${label}\\s*:?\\s*(\\d{1,2})\\s+(${MONTHS.join('|')})\\s+(20\\d{2})`));
  const month = m && MONTHS.indexOf(m[2]) + 1;
  return m && isRealDate(Number(m[3]), month, Number(m[1])) ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}
/** One announcement page as a round, or null when it has no title or closing date (a test post, a changed layout). */
function parseAnnouncement(html, page) {
  const title = plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]);
  const dates = plain(html.match(/class="bp-info-dates"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
  const to = dayAfter('ينتهي', dates), from = dayAfter('يبدأ', dates) || to;
  if (title.length < 5 || !to || from > to) return null;
  const tracks = [...html.matchAll(/class="bp-tag"[^>]*>([\s\S]*?)<\/span>/g)].map(m => plain(m[1])).filter(Boolean).join('، ').slice(0, 400);
  const text = plain(html.match(/class="bp-prose"[^>]*>([\s\S]*?)<\/div>/)?.[1]).slice(0, 1500);
  const href = decode(html.match(/class="bp-apply-btn"\s+href="([^"]+)"/)?.[1] || '');
  const url = /^https?:\/\//i.test(href) ? href.slice(0, 500) : '';
  const all = `${title} ${tracks} ${text}`;
  return { id: page.id, page: page.url, title: title.slice(0, 220), from, to, tracks, text, url, funder: SEED.find(r => r.id === page.id)?.funder || funderOf(title, url), ...(HEALTH.test(all) ? { health: true } : {}), ...(HIJRI.test(`${title} ${tracks}`) ? { hijri: true } : {}) };
}

// ---- Naming: the same funder is written many ways, and one link host can belong to many funders.
const SHARED = /(?:^|\.)(?:t\.co|x\.com|twitter\.com|forms\.gle|google\.com|linktr\.ee|surveymonkey\.com|replit\.app|bit\.ly|almonasib\.sa)$/;
function siteKey(url) {
  const host = urlHost(url || '');
  if (!host || SHARED.test(host)) return '';
  if (host.endsWith('.mytts.sa')) return host; // one portal company, one subdomain per funder
  const p = host.split('.');
  return p.slice(/^(?:org|com|gov|net|edu)$/.test(p.at(-2)) ? -3 : -2).join('.');
}
const GENERIC = new Set(['مؤسسه', 'موسسه', 'وقف', 'اوقاف', 'الخيريه', 'الاهليه', 'الوقفيه', 'الانسانيه', 'القابضه', 'الشيخ', 'بن', 'ابن', 'لخدمه', 'المجتمع', 'وعائلته', 'واخوانه', 'والوقفيه', 'مجموعه'].map(normalizeName));
const core = name => [...new Set(normalizeName(String(name).replace(/\([^)]*\)/g, ' ')).split(/[^\p{L}\p{N}]+/u).filter(t => t && !GENERIC.has(t)))];
/** How well two names agree: 0 no, higher is closer. One shared word counts only when it is the whole name. */
function nameMatch(a, b) {
  const x = core(a), y = new Set(core(b));
  if (!x.length || !x.every(t => y.has(t))) return 0;
  const extra = y.size - x.length;
  return extra === 0 ? 10 : x.length >= 2 && extra <= 2 ? 5 - extra : 0;
}
const VERB = /\s+(?:عن\s+(?:بدء|قرب)|[يت]?علن|[يت]علن|[يت]ستقبل|[يت]بدأ|[يت]فتح|تطلق|يطلق|تدعو|يدعو|أعلنت?|بدأت?|فتح)(?=\s|$)/;
function funderOf(title, url) {
  const key = siteKey(url), known = SEED.filter(r => r.funder);
  const bySite = key && known.find(r => siteKey(r.url) === key);
  if (bySite) return bySite.funder;
  const name = title.replace(/^(?:تعلن|يعلن|أعلنت?)\s+/, '').split(VERB)[0].trim().slice(0, 100);
  return known.find(r => nameMatch(r.funder, name) >= 3)?.funder || name;
}

/** An announcement marked `skip` in the log (a repeated post, a calendar notice) is not a grant to apply for. */
const SKIPPED = new Set(SEED.filter(r => r.skip).map(r => r.id));
const isSkipped = url => SKIPPED.has(idOf(url));
/** Qalbi is in Riyadh: a region that is named and leaves it out does not take our application. */
const leavesOutRiyadh = region => Boolean(region) && !/الرياض|جميع|كل المناطق|كافة/.test(region);
/**
 * Where a funder's round applies. `out`: this announcement names other regions. `hint`: it names none, but an earlier
 * round of the funder was for other regions, so the team checks before preparing anything.
 */
function regionOf({ funder, page, region: stated }, rounds) {
  const own = rounds.find(r => page && idOf(page) === r.id);
  if (own?.region) return { out: leavesOutRiyadh(own.region), region: own.region, hint: '' };
  if (stated) return { out: leavesOutRiyadh(stated), region: stated, hint: '' };
  const past = rounds.filter(r => r !== own && r.region && nameMatch(r.funder, funder) >= 3).sort((a, b) => b.from.localeCompare(a.from));
  return { out: false, region: '', hint: past.length && past.every(r => leavesOutRiyadh(r.region)) ? past[0].region : '' };
}
const idOf = url => { try { const u = new URL(url); return u.hostname === 'almonasib.sa' ? decodeURIComponent(u.pathname).split('/').at(-1) : ''; } catch { return ''; } };

/** Seed, then what the monitor read since (it replaces the seed's copy), then the team's entries with two dates. */
function allRounds(stored = {}, manual = []) {
  return mergedRounds(stored, manual).filter(r => !r.skip && r.funder && isDay(r.from) && isDay(r.to));
}
function mergedRounds(stored, manual) {
  const rounds = new Map(SEED.map(r => [r.id, r]));
  for (const r of Object.values(stored)) if (!r.unreadable) { const old = rounds.get(r.id); rounds.set(r.id, { ...(old?.region ? { region: old.region } : {}), ...(old?.skip ? { skip: true } : {}), ...r, funder: old?.funder || r.funder }); }
  for (const o of manual) if (isDay(o.openingDate) && isDay(o.deadline) && o.openingDate <= o.deadline && o.sourceName) rounds.set(`manual-${o.id}`, { id: `manual-${o.id}`, title: o.title || '', page: o.opportunityUrl || '', funder: o.sourceName, from: o.openingDate, to: o.deadline, tracks: o.category || '', url: o.applicationUrl || o.opportunityUrl || '' });
  return [...rounds.values()];
}
/** Every announcement in the log, newest first, for the archive page: repeated posts too, only the empty one left out. */
function archive(stored = {}, manual = [], today) {
  return mergedRounds(stored, manual).filter(r => r.funder && isDay(r.from) && isDay(r.to))
    .map(r => ({ id: r.id, funder: r.funder, title: r.title || '', from: r.from, to: r.to, status: r.to < today ? 'مغلقة' : r.from > today ? 'لم تفتح بعد' : 'مفتوحة', tracks: r.tracks || '', region: r.region || '', health: Boolean(r.health), url: r.url || '', page: r.page || (/^\d+$/.test(r.id) ? `https://almonasib.sa${encodeURI(LIST_PATH)}${r.id}` : '') }))
    .sort((a, b) => b.from.localeCompare(a.from) || b.to.localeCompare(a.to));
}
const yearDay = d => days(`${d.slice(0, 4)}-01-01`, d);
const near = (a, b) => { const gap = Math.abs(yearDay(a) - yearDay(b)); return Math.min(gap, 365 - gap) <= 35; };
/**
 * The next round of every funder in the log. Rounds that fall within 35 days of each other in different years are one
 * season; the forecast is the season's last round, one year on. `times` is how many years the season was seen in.
 */
function forecast(rounds, today) {
  const byFunder = new Map(), out = [];
  for (const r of rounds) { const k = core(r.funder).join(' ') || r.funder; byFunder.set(k, [...(byFunder.get(k) || []), r]); }
  for (const list of byFunder.values()) {
    const seasons = [], sites = [...new Set(list.map(r => siteKey(r.url)).filter(Boolean))];
    for (const r of list.sort((a, b) => a.from.localeCompare(b.from))) {
      const s = seasons.find(s => s.some(x => near(x.from, r.from)));
      if (s) s.push(r); else seasons.push([r]);
    }
    for (const s of seasons) {
      const last = s.at(-1), length = days(last.from, last.to);
      // Whole years on: a leap day becomes 1 March through the Date constructor.
      let from, n = 0;
      do { n++; from = new Date(Date.UTC(Number(last.from.slice(0, 4)) + n, Number(last.from.slice(5, 7)) - 1, Number(last.from.slice(8)))).toISOString().slice(0, 10); } while (addDays(from, length) < today);
      // Ten days' grace: a round opened in late December belongs to the coming year.
      const times = new Set(s.map(r => addDays(r.from, 10).slice(0, 4))).size;
      out.push({ funder: last.funder, from, to: addDays(from, length), times, past: s.map(r => ({ from: r.from, to: r.to })), health: s.some(r => r.health), hijri: s.some(r => r.hijri), region: last.region || '', tracks: last.tracks || '', url: last.url || '', sites });
    }
  }
  return out;
}

module.exports = { isSkipped, regionOf, SEED, SITEMAP, parseSitemap, due, parseAnnouncement, allRounds, archive, forecast, siteKey, nameMatch, near, funderOf };
