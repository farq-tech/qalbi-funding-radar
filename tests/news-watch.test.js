'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const nw = require('../lib/news-watch');

const now = new Date('2026-12-10T12:00:00Z');
const rss = items => `<rss><channel>${items.map(i => `<item><title>${i.title}</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(i.url)}&amp;c=1</link><description>${i.description || ''}</description><pubDate>${i.date}</pubDate><News:Source>${i.outlet || 'واس'}</News:Source></item>`).join('')}</channel></rss>`;

test('reads the feed: the article address, not the search engine redirect', () => {
  const [item] = nw.parseRss(rss([{ title: 'صندوق الوقف الصحي يطلق منحة', url: 'https://www.spa.gov.sa/n/1', date: 'Mon, 08 Dec 2026 10:00:00 GMT' }]));
  assert.equal(item.url, 'https://www.spa.gov.sa/n/1');
  assert.equal(item.outlet, 'واس');
});

test('keeps recent Saudi coverage of a funder and funding; drops old, foreign, off-topic and unnamed', () => {
  const w = { name: 'صندوق الوقف الصحي', type: 'grant' };
  const item = (title, date = 'Mon, 08 Dec 2026 10:00:00 GMT', description = '') => ({ title, description, url: 'https://x.test/a', published: date, outlet: 'واس' });
  assert.equal(nw.relevant(item('صندوق الوقف الصحي يوقع اتفاقية لدعم الأطفال المصابين بأمراض القلب'), w, now), true);
  assert.equal(nw.relevant(item('صندوق الوقف الصحي يفتح باب التقديم على منحة المسارات'), w, now), true);
  assert.equal(nw.relevant(item('صندوق الوقف الصحي يفتح باب التقديم', 'Mon, 08 Sep 2025 10:00:00 GMT'), w, now), false, 'older than 45 days');
  assert.equal(nw.relevant(item('صندوق الوقف الصحي في مصر يدعم علاج المرضى'), w, now), false, 'abroad');
  assert.equal(nw.relevant(item('صندوق الوقف الصحي يعقد اجتماعه السنوي'), w, now), false, 'no funding or health support');
  assert.equal(nw.relevant(item('جهة أخرى تطلق منحة صحية'), w, now), false, 'funder not named');
  const csr = { name: 'مصرف الراجحي', type: 'csr' };
  assert.equal(nw.relevant(item('مصرف الراجحي يدعم جمعية لعلاج مرضى القلب'), csr, now), true);
  assert.equal(nw.relevant(item('مصرف الراجحي يعلن نتائجه المالية'), csr, now), false);
});

test('the watch list: national funders, CSR, platforms, subjects and the radar\'s health funders, once each, walked in batches', () => {
  const list = nw.watchList(['صندوق الوقف الصحي', 'جمعية خيرية للقلب', 'جمعية خيرية للقلب']);
  assert.equal(list.filter(w => w.name === 'صندوق الوقف الصحي').length, 1);
  assert.ok(list.some(w => w.type === 'csr') && list.some(w => w.type === 'platform') && list.some(w => w.type === 'topic'));
  assert.equal(list.filter(w => w.name === 'جمعية خيرية للقلب').length, 1);
  const seen = new Set(); let cursor = 0;
  for (let i = 0; i < Math.ceil(list.length / nw.PER_RUN); i++) { const b = nw.batch(list, cursor); b.items.forEach(w => seen.add(w.name)); cursor = b.next; }
  assert.equal(seen.size, list.length, 'every name is searched within a full cycle');
});

test('a kept item becomes a card that says it is press coverage, with the date and outlet, to be confirmed', () => {
  const o = nw.toOpportunity({ title: 'صندوق الوقف الصحي يطلق منحة', description: 'تفاصيل', url: 'https://spa.gov.sa/1', published: 'Mon, 08 Dec 2026 10:00:00 GMT', outlet: 'واس' }, { name: 'صندوق الوقف الصحي', type: 'grant' });
  assert.equal(o.sourceName, 'صندوق الوقف الصحي · في الأخبار');
  assert.match(o.extra.confidence, /ليس إعلانًا رسميًا/);
  assert.match(o.extra.excerpt, /خبر في واس، 2026-12-08/);
  assert.equal(o.extra.windowStatus, 'يحتاج تحقق');
});

test('X: one search for a group of names, posts read with their author link', () => {
  const q = nw.xQuery([{ name: 'صندوق الوقف الصحي' }, { name: 'منصة إحسان' }]);
  assert.match(q, /"صندوق الوقف الصحي" OR "منصة إحسان"/);
  assert.match(q, /lang:ar -is:retweet/);
  const [p] = nw.parseX({ data: [{ id: '9', text: 'فتح باب التقديم', author_id: '1', created_at: '2026-12-08T10:00:00Z' }], includes: { users: [{ id: '1', username: 'saudihef' }] } });
  assert.equal(p.url, 'https://x.com/saudihef/status/9');
});

test('pre-mortem: every dropped item has a reason; the funder named without a cue is a near miss', () => {
  const { dropReason, DROP_LABELS } = require('../lib/news-watch');
  const now = new Date('2026-12-11T00:00:00Z');
  const watch = { name: 'مؤسسة الراجحي', type: 'grant' };
  const item = (title, published = '2026-12-05T00:00:00Z') => ({ title, description: '', url: 'https://example.org/n', published, outlet: '' });
  assert.equal(dropReason(item('مؤسسة الراجحي تحتفي بيوم التطوع'), watch, now), 'no-cue');
  assert.equal(dropReason(item('مؤسسة الراجحي تطلق منحة لدعم الجمعيات'), watch, now), '');
  assert.equal(dropReason(item('مؤسسة الراجحي تطلق منحة', '2026-08-01T00:00:00Z'), watch, now), 'old');
  assert.equal(dropReason(item('جهة أخرى تطلق منحة'), watch, now), 'unnamed');
  for (const r of ['invalid', 'old', 'abroad', 'off-topic', 'unnamed', 'no-cue']) assert.ok(DROP_LABELS[r]);
});
