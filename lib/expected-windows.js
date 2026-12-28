'use strict';
/**
 * Grant windows we expect because the funder opened at the same time before. A past pattern, never an announced date:
 * everything built from this list says «متوقعة» and asks the team to check the official site.
 * PATTERNS are rules the funder states itself; every other forecast comes from the log of rounds (lib/cycles.js).
 */
const cycles = require('./cycles');
const QUARTER = 'تعلن نوافذ ربعية مدتها نحو أسبوع، وآخرها من 4 إلى 10 أكتوبر 2026. مواعيد بقية الأرباع تقدير من بداية الربع';
const PATTERNS = {
  'walmosa.org': { name: 'سعد وعبدالعزيز الموسى الخيرية', windows: ['01', '04', '07', '10'].map(m => ({ from: `${m}-04`, to: `${m}-10`, basis: QUARTER })) },
  'hasfound.org': { name: 'حسن عباس شربتلي', windows: [{ from: '09-01', to: '10-31', basis: 'شروط المؤسسة تذكر استقبال الطلبات من 1 سبتمبر إلى 31 أكتوبر من كل عام' }] },
  'rajhifoundation.org': { name: 'عبدالله الراجحي الخيرية', windows: [{ from: '07-01', to: '08-31', basis: 'تذكر المؤسسة أن بوابة المنح تفتح في يوليو وأغسطس من كل عام' }] },
};
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const TIMES = n => (n >= 3 ? `تكررت في ${n} سنوات` : n === 2 ? 'تكررت في سنتين' : 'مرة واحدة فقط');
const basisOf = w => `${TIMES(w.times)}، وآخرها من ${w.past.at(-1).from} إلى ${w.past.at(-1).to}${w.hijri ? '. برامج المواسم تتبع التقويم الهجري، فقد تتقدم نحو 11 يومًا' : ''}`;

/** The current or next expected window of each season of each funder, linked to the radar's record when there is one. */
function expectedWindows(funders, today, rounds = cycles.allRounds()) {
  const year = Number(today.slice(0, 4)), out = [];
  const sites = new Map();
  for (const f of funders) for (const url of [f.study?.officialSite, f.site]) { const k = cycles.siteKey(url); if (k && !sites.has(k)) sites.set(k, f); }
  const recordOf = (name, keys) => keys.map(k => sites.get(k)).find(Boolean)
    || funders.map(f => ({ f, score: cycles.nameMatch(name, f.name) })).filter(x => x.score).sort((a, b) => b.score - a.score)[0]?.f;
  const push = (w, name, keys, url) => { const f = recordOf(name, keys); out.push({ ...w, key: keys[0] || name, id: f?.id ?? null, name: f?.name || name, href: f ? `/organization.html?id=${f.id}` : url || '/calendar.html', opensIn: days(today, w.from) }); };
  const stated = new Map();
  for (const [key, p] of Object.entries(PATTERNS)) {
    const next = p.windows.flatMap(w => [year, year + 1].map(y => ({ from: `${y}-${w.from}`, to: `${y}-${w.to}`, basis: w.basis })))
      .filter(w => w.to >= today).sort((a, b) => a.from.localeCompare(b.from))[0];
    stated.set(key, p.windows.map(w => `2027-${w.from}`));
    push({ ...next, times: 0, strength: 'من نمط الجهة', past: [], health: false, region: '', tracks: '' }, p.name, [key], `https://${key}/`);
  }
  for (const w of cycles.forecast(rounds, today)) {
    const { sites: keys, funder, url, hijri, ...rest } = w;
    if (keys.some(k => stated.get(k)?.some(d => cycles.near(d, w.from)))) continue; // the funder's own words win
    push({ ...rest, strength: TIMES(w.times), basis: basisOf(w) }, funder, keys, url);
  }
  return out.sort((a, b) => a.from.localeCompare(b.from) || b.times - a.times);
}
/** Which reminder is due: 60 days before, then 14. A range, so a day the server was down does not lose it. */
const reminderStage = opensIn => (opensIn < 0 || opensIn > 60 ? null : opensIn <= 14 ? 14 : 60);
/** One phone message for all the windows that reach a stage together, instead of one each. */
function reminderMessage(windows) {
  const names = [...new Set(windows.map(w => w.name))];
  if (windows.length === 1) return { title: `نافذة متوقعة: ${String(names[0]).slice(0, 60)}`, body: `يُتوقع أن تفتح نحو ${windows[0].from}، ولم تُعلن بعد. ${windows[0].basis}.`, url: windows[0].href };
  return { title: `نوافذ منح متوقعة: ${windows.length}`, body: `${names.slice(0, 4).join('، ')}${names.length > 4 ? ` و${names.length - 4} أخرى` : ''}. متوقعة من مواعيد سابقة ولم تُعلن بعد.`, url: '/calendar.html' };
}

module.exports = { expectedWindows, reminderStage, reminderMessage };
