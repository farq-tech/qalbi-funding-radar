'use strict';
/**
 * Grant windows we expect because the funder opened at the same time before. A past pattern, never an announced date:
 * everything built from this list says «متوقعة» and asks the team to check the official site.
 * shortcut: a fixed list keyed by website host, move it to a team-edited field when it passes about ten funders.
 */
const QUARTER = 'تعلن نوافذ ربعية مدتها نحو أسبوع، وآخرها من 4 إلى 10 أكتوبر 2026. مواعيد بقية الأرباع تقدير من بداية الربع';
const WINDOWS = {
  'almajed.org.sa': [
    { from: '01-04', to: '01-15', basis: 'الفترة الأولى لعام 2026 كانت من 4 إلى 15 يناير. موعد 2027 لم يُعلن، والتسجيل في بوابة «أثر ماجد» الجديدة مطلوب قبل التقديم' },
    { from: '05-25', to: '06-05', basis: 'الفترة الثانية لعام 2025 كانت من 25 مايو إلى 5 يونيو' },
  ],
  'walmosa.org': ['01', '04', '07', '10'].map(m => ({ from: `${m}-04`, to: `${m}-10`, basis: QUARTER })),
  'hasfound.org': [{ from: '09-01', to: '10-31', basis: 'شروط المؤسسة تذكر استقبال الطلبات من 1 سبتمبر إلى 31 أكتوبر من كل عام' }],
  'rajhifoundation.org': [{ from: '07-01', to: '08-31', basis: 'تذكر المؤسسة أن بوابة المنح تفتح في يوليو وأغسطس من كل عام' }],
};
const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** The current or next expected window of each listed funder; one entry per website, however many records it has. */
function expectedWindows(funders, today) {
  const out = new Map(), year = Number(today.slice(0, 4));
  for (const f of funders) {
    const key = host(f.study?.officialSite);
    if (!Object.hasOwn(WINDOWS, key) || out.has(key)) continue;
    const next = WINDOWS[key].flatMap(w => [year, year + 1].map(y => ({ from: `${y}-${w.from}`, to: `${y}-${w.to}`, basis: w.basis })))
      .filter(w => w.to >= today).sort((a, b) => a.from.localeCompare(b.from))[0];
    out.set(key, { ...next, key, id: f.id, name: f.name, href: `/organization.html?id=${f.id}`, opensIn: days(today, next.from) });
  }
  return [...out.values()].sort((a, b) => a.from.localeCompare(b.from));
}
/** Which reminder is due: 60 days before, then 14. A range, so a day the server was down does not lose it. */
const reminderStage = opensIn => (opensIn < 0 || opensIn > 60 ? null : opensIn <= 14 ? 14 : 60);

module.exports = { expectedWindows, reminderStage };
