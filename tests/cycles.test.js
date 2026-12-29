'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cycles = require('../lib/cycles');

const BASE = 'https://almonasib.sa/' + encodeURIComponent('صفحة-إعلانات-الجهات-المانحة') + '/';
const page = ({ title = 'الملوان الوقفية تعلن عن بدء استقبال طلبات المنح', from = '<b>يبدأ:</b> 28 ديسمبر 2026', to = '<b>ينتهي:</b> ٣٠ ديسمبر ٢٠٢٦', href = 'https://gate.almalwan.org/register' } = {}) => `<h1>${title}</h1>
<div class="bp-prose"><p>المجالات التالية:&amp;nbsp;</p><ul><li>الرعاية الصحية</li></ul></div>
<span class="bp-tag">الدعوة</span> <span class="bp-tag">الرعاية الصحية</span>
<div class="bp-info-dates"><span>${from}</span><span>${to}</span></div><a class="bp-apply-btn" href="${href}" target="_blank">تقديم</a>`;

test('an announcement page becomes a round with its dates, tracks, link and known funder', () => {
  const r = cycles.parseAnnouncement(page(), { id: '162', url: `${BASE}162` });
  assert.deepEqual([r.from, r.to, r.tracks, r.url, r.funder, r.health], ['2026-12-28', '2026-12-30', 'الدعوة، الرعاية الصحية', 'https://gate.almalwan.org/register', 'الملوان الوقفية', true]);
  assert.equal(r.text, 'المجالات التالية: الرعاية الصحية');
});
test('a test post, a missing or impossible date and an unsafe link are not trusted', () => {
  const read = o => cycles.parseAnnouncement(page(o), { id: '1', url: BASE });
  assert.equal(read({ title: 'aaa' }), null);
  assert.equal(read({ to: '' }), null);
  assert.equal(read({ to: '<b>ينتهي:</b> 31 نوفمبر 2026' }), null);
  assert.equal(read({ to: '<b>ينتهي:</b> 1 ديسمبر 2026' }), null, 'closes before it opens');
  assert.equal(read({ href: 'javascript:alert(1)' }).url, '');
});
test('a funder that is not in the log is named from the title', () => {
  assert.equal(cycles.funderOf('وقف النخبة الجديد يعلن عن بدء استقبال الطلبات', 'https://t.co/x'), 'وقف النخبة الجديد');
  assert.equal(cycles.funderOf('تعلن مؤسسة نماء الغد عن بدء استقبال الطلبات', ''), 'مؤسسة نماء الغد');
});
test('only new, edited and still-open pages are read', () => {
  const xml = [['164', '2026-12-27T22:00:00+03:00'], ['12', '2025-01-01T00:00:00+03:00'], ['13', '2027-01-05T00:00:00+03:00'], ['900', '2026-12-30T00:00:00+03:00']].map(([id, at]) => `<url>\n<loc>${BASE}${id}</loc>\n<lastmod>${at}</lastmod></url>`).join('') + '<url><loc>https://almonasib.sa/faq/3</loc></url><url><loc>https://example.org/900</loc></url>';
  const pages = cycles.parseSitemap(xml);
  assert.equal(pages.length, 4);
  assert.deepEqual(cycles.due(pages, {}, '2026-12-28').map(p => p.id), ['900', '164', '13']);
  const read = Object.fromEntries(['900', '164', '13'].map(id => [id, { id, checkedAt: '2027-01-06T00:00:00Z' }]));
  assert.deepEqual(cycles.due(pages, read, '2027-01-06'), []);
});
test('the forecast joins a season across the new year, counts its years, and moves its last round one year on', () => {
  const round = (from, to, extra) => ({ id: from, funder: 'جهة', from, to, ...extra });
  const f = cycles.forecast([round('2026-01-04', '2026-01-15'), round('2026-12-27', '2027-01-07', { health: true }), round('2025-05-25', '2025-06-05')], '2026-12-28');
  assert.deepEqual(f.map(w => [w.from, w.to, w.times, w.health]).sort(), [['2027-05-25', '2027-06-05', 1, false], ['2027-12-27', '2028-01-07', 2, true]]);
});
test('names agree by their distinctive words, never by one shared word', () => {
  assert.ok(cycles.nameMatch('الملوان الوقفية', 'مؤسسة الملوان الخيرية'));
  assert.equal(cycles.nameMatch('طلال الخيرية', 'مؤسسة الوليد بن طلال الإنسانية'), 0);
  assert.equal(cycles.siteKey('https://t.co/abc'), '');
  assert.equal(cycles.siteKey('https://grants.almajed.org.sa/'), 'almajed.org.sa');
  assert.notEqual(cycles.siteKey('https://a.grants.mytts.sa/'), cycles.siteKey('https://b.grants.mytts.sa/'));
});
test('a team entry with two dates joins the log, and what was read again replaces the seed', () => {
  const rounds = cycles.allRounds({ 162: { id: '162', funder: 'اسم آخر', from: '2026-12-28', to: '2027-01-02' }, 900: { id: '900', unreadable: true } }, [{ id: 'm', sourceName: 'جهة اليد', openingDate: '2026-11-01', deadline: '2026-11-05' }, { id: 'n', sourceName: 'بلا فتح', deadline: '2026-11-05' }]);
  assert.deepEqual([rounds.find(r => r.id === '162').to, rounds.find(r => r.id === '162').funder], ['2027-01-02', 'الملوان الوقفية']);
  assert.ok(rounds.some(r => r.id === 'manual-m'));
  assert.ok(!rounds.some(r => ['manual-n', '900', '134'].includes(r.id)));
});
test('the archive lists every announcement newest first with its state, and leaves out only the empty post', () => {
  const list = cycles.archive({}, [{ id: 'm', title: 'إعلان الفريق', sourceName: 'جهة اليد', openingDate: '2027-02-01', deadline: '2027-02-05', opportunityUrl: 'https://x.com/a' }], '2026-12-29');
  assert.equal(list.length, cycles.SEED.length); // one empty post out, one team entry in
  assert.deepEqual([list[0].title, list[0].status, list[0].page], ['إعلان الفريق', 'لم تفتح بعد', 'https://x.com/a']);
  assert.equal(list.find(r => r.id === '162').status, 'مفتوحة');
  assert.equal(list.find(r => r.id === '162').page, `${BASE}162`);
  assert.equal(list.find(r => r.id === '12').status, 'مغلقة');
  assert.ok(list.every(r => r.title && r.funder));
});
