'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-monitor-'));
process.env.DATA_DIR = DATA_DIR;
process.env.LOG_SILENT = '1';
process.env.MONITOR_DISABLED = '1';
process.env.MONITOR_HOST_INTERVAL_MS = '0';
const monitor = require('../monitor');
const t = monitor._test;

test('deadlines are only taken from explicit closing cues and must be real dates', () => {
  assert.equal(t.extractExplicitDeadline('نُشر الخبر في 2026-11-01 عن برنامج المنح'), null, 'a publication date is not a deadline');
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم 15 ديسمبر 2026'), '2026-12-15');
  assert.equal(t.extractExplicitDeadline('يستمر استقبال الطلبات حتى ٢٠٢٧-٠١-١٠'), '2027-01-10');
  assert.equal(t.extractExplicitDeadline('آخر موعد 2026-02-30'), null, 'impossible date rejected');
  assert.equal(t.extractDeadline('31/04/2026'), '', 'April has 30 days');
});

function source(id = 'donor-40') { return { id, name: 'جهة تجريبية', url: 'https://donor.example/news' }; }

test('a changed title or URL on the same source keeps the same opportunity id', () => {
  const state = t.emptyState();
  const src = source();
  const link = { title: 'فتح باب التقديم على منحة البرامج الصحية', url: 'https://donor.example/news/123', excerpt: 'فتح باب التقديم على منحة دعم البرامج الصحية' };
  assert.equal(t.recordOpportunity(state, src, link, { currentOpen: true }), true);
  const [id] = Object.keys(state.opportunities);
  // Title edited on the site, same announcement URL (with tracking params).
  assert.equal(t.recordOpportunity(state, src, { ...link, title: 'فتح باب التقديم على منحة البرامج الصحية 2027', url: 'https://www.donor.example/news/123/?utm_source=x' }, { currentOpen: true }), false);
  assert.deepEqual(Object.keys(state.opportunities), [id]);
  assert.equal(state.opportunities[id].previousVersions.length, 1);
  // URL moved, same title.
  assert.equal(t.recordOpportunity(state, src, { ...link, title: 'فتح باب التقديم على منحة البرامج الصحية 2027', url: 'https://donor.example/grants/health' }, { currentOpen: true }), false);
  assert.deepEqual(Object.keys(state.opportunities), [id]);
  assert.equal(state.opportunities[id].sourceId, 'donor-40');
});

test('distinct items that share the listing page URL are not merged', () => {
  const state = t.emptyState();
  const src = source('ncnp-products');
  const shared = 'https://donor.example/news';
  t.recordOpportunity(state, src, { title: 'خدمة مجانية للتحول الرقمي للجمعيات', url: shared, excerpt: 'دعم مجاني تقدم الآن' }, { currentOpen: true, opportunityUrl: shared });
  t.recordOpportunity(state, src, { title: 'خدمة بخصم خاص للحوكمة والامتثال', url: shared, excerpt: 'دعم بخصم تقدم الآن' }, { currentOpen: true, opportunityUrl: shared });
  assert.equal(Object.keys(state.opportunities).length, 2);
});

test('no deadline is invented and a past explicit deadline closes the window', () => {
  const state = t.emptyState();
  t.recordOpportunity(state, source(), { title: 'منحة دعم المبادرات الصحية', url: 'https://donor.example/a', excerpt: 'فتح باب التقديم لمنح الدعم. نشر بتاريخ 2026-10-01' }, { currentOpen: true });
  t.recordOpportunity(state, source(), { title: 'منحة دعم البرامج المجتمعية', url: 'https://donor.example/b', excerpt: 'فتح باب التقديم لمنح الدعم، آخر موعد للتقديم 2026-01-15' }, { currentOpen: true });
  const items = Object.values(state.opportunities);
  const a = items.find(item => item.opportunityUrl.endsWith('/a')), b = items.find(item => item.opportunityUrl.endsWith('/b'));
  assert.equal(a.deadline, null);
  assert.equal(a.deadlineBasis, 'غير معلن في المصدر');
  assert.equal(b.deadline, '2026-01-15');
  assert.equal(b.windowStatus, 'مغلق');
});

test('recordCheck keeps a bounded log with consecutive failures', () => {
  const prior = {};
  t.recordCheck(prior, { ok: false, startedAt: Date.now(), error: 'HTTP 503' });
  t.recordCheck(prior, { ok: false, startedAt: Date.now(), error: 'HTTP 503' });
  assert.equal(prior.consecutiveFailures, 2);
  assert.equal(prior.lastResult, 'error');
  t.recordCheck(prior, { ok: true, startedAt: Date.now() });
  assert.equal(prior.consecutiveFailures, 0);
  assert.ok(prior.lastSuccessAt);
  for (let i = 0; i < 30; i++) t.recordCheck(prior, { ok: true, startedAt: Date.now() });
  assert.equal(prior.checkHistory.length, 20);
});

test('publishedOpportunities collapses the same announcement listed twice on one source', async () => {
  const state = t.emptyState();
  const src = source();
  t.recordOpportunity(state, src, { title: 'فتح باب التقديم على منحة البرامج', url: 'https://donor.example/n/9', excerpt: 'فتح باب التقديم على منحة دعم' }, { currentOpen: true });
  t.recordOpportunity(state, src, { title: 'اقرأ المزيد عن فتح باب التقديم لمنح الدعم والبرامج', url: 'https://donor.example/n/9', excerpt: 'فتح باب التقديم على منحة دعم' }, { currentOpen: true });
  // The second title is different and the URL is the same -> resolved to the same record already.
  assert.equal(Object.keys(state.opportunities).length, 1);
  const published = await t.publishedOpportunities(state);
  assert.equal(published.length, 1);
});

test('an unreadable state file is preserved, not overwritten', async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(t.STATE_FILE, '{broken json');
  const state = await t.readState();
  assert.deepEqual(state.opportunities, {});
  assert.ok(fs.readdirSync(DATA_DIR).some(name => name.startsWith('opportunity-monitor.json.corrupt-')));
  fs.unlinkSync(t.STATE_FILE);
});

test('a scan records robots.txt refusals and HTTP failures per source instead of reporting "no opportunities"', async () => {
  // Register one custom donor source through the workspace file.
  fs.writeFileSync(path.join(DATA_DIR, 'qalbi-workspace.json'), JSON.stringify({ customDonors: [{ id: 40, 'الجهة': 'جهة محجوبة', 'رابط مصدر الرصد': 'https://blocked.example/news' }, { id: 41, 'الجهة': 'جهة معطلة', 'رابط مصدر الرصد': 'https://down.example/news' }] }));
  const original = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async url => {
    requested.push(String(url));
    const robots = String(url).endsWith('/robots.txt');
    if (String(url).includes('blocked.example')) return { status: 200, ok: true, text: async () => robots ? 'User-agent: *\nDisallow: /' : '', headers: { get: () => null } };
    if (robots) return { status: 404, ok: false, text: async () => '', headers: { get: () => null } };
    return { status: 503, ok: false, text: async () => '', headers: { get: key => key === 'retry-after' ? '3600' : null } };
  };
  try {
    const result = await monitor.runMonitor(['donor-40', 'donor-41']);
    assert.equal(result.started, true);
  } finally { globalThis.fetch = original; }
  assert.ok(!requested.includes('https://blocked.example/news'), 'disallowed page never fetched');
  const status = await monitor.getStatus();
  const blocked = status.sources.find(item => item.id === 'donor-40');
  const down = status.sources.find(item => item.id === 'donor-41');
  assert.equal(blocked.lastResult, 'blocked-by-robots');
  assert.equal(blocked.error, 'الموقع لا يسمح بالفحص الآلي؛ افتحه يدويًا', 'staff see what to do, not robots.txt');
  assert.equal(down.lastResult, 'error');
  assert.equal(down.error, 'موقع الجهة متعطل الآن؛ يُعاد الفحص تلقائيًا', 'staff see a plain reason, not HTTP 503');
  assert.equal(down.consecutiveFailures, 1);
  assert.ok(down.nextRetryAt, 'failed source gets an automatic retry time');
  assert.equal(blocked.nextRetryAt, null, 'robots refusals are not retried automatically');
  assert.equal(status.failed, 2);
  assert.equal(status.complete, false);
  assert.match(status.note, /لا يعني عدم وجود فرص/);
  assert.equal(requested.filter(url => url === 'https://down.example/news').length, 1, 'long Retry-After is not hammered');
});

test('findings from a retired source are hidden unless the team tracks them', async () => {
  const state = t.emptyState();
  const retired = { id: 'ncnp-competitions', name: 'المركز الوطني · المنافسات', url: 'https://ncnp.gov.sa/ar/competitions', kind: 'website' };
  t.recordOpportunity(state, retired, { title: 'فتح باب التقديم على منحة البرامج', url: 'https://ncnp.gov.sa/ar/competitions/1', excerpt: 'فتح باب التقديم على منحة دعم' }, { currentOpen: true, sourceUrl: retired.url });
  t.recordOpportunity(state, retired, { title: 'فتح باب التقديم على منحة التشغيل', url: 'https://ncnp.gov.sa/ar/competitions/2', excerpt: 'فتح باب التقديم على منحة تشغيل' }, { currentOpen: true, sourceUrl: retired.url });
  const ids = Object.keys(state.opportunities);
  assert.equal(ids.length, 2);
  assert.equal((await t.publishedOpportunities(state)).length, 0);
  // The same items from an active source are published (guards against a vacuous pass).
  const live = t.emptyState();
  t.recordOpportunity(live, source(), { title: 'فتح باب التقديم على منحة البرامج', url: 'https://donor.example/n/1', excerpt: 'فتح باب التقديم على منحة دعم' }, { currentOpen: true });
  assert.equal((await t.publishedOpportunities(live)).length, 1);
  fs.writeFileSync(path.join(DATA_DIR, 'qalbi-workspace.json'), JSON.stringify({ opportunityApplications: { [ids[0]]: { stage: 'قيد الدراسة' } } }));
  try {
    const published = await t.publishedOpportunities(state);
    assert.deepEqual(published.map(item => item.id), [ids[0]]);
  } finally { fs.unlinkSync(path.join(DATA_DIR, 'qalbi-workspace.json')); }
});

test('cleanExcerpt drops icon names and site menus', () => {
  assert.equal(t.cleanExcerpt('close search منتجات الصندوق الرئيسية search arrow_outward notes الرئيسية عن الصندوق اتصل بنا'), '');
  assert.equal(t.cleanExcerpt('تعلن المؤسسة بدء استقبال طلبات المنح arrow_outward'), 'تعلن المؤسسة بدء استقبال طلبات المنح');
});

test('closed ASF grants collapse into one calendar card, tracked ones stay', () => {
  const grant = (id, title, status = 'مغلق') => ({ id, title, sourceName: 'صندوق دعم الجمعيات · المنح الاعتيادية', windowStatus: status, firstSeen: '2026-01-01', lastSeen: '2026-12-01' });
  const other = { id: 'x', title: 'إعلان آخر', sourceName: 'جهة', windowStatus: 'يحتاج تحقق' };
  const items = [grant('a', 'منحة البرامج والمشاريع'), grant('b', 'منحة المصروفات التشغيلية'), grant('c', 'منحة دعم رأس المال البشري'), other];
  const out = t.collapseClosedAsfGrants(items, new Set(['c']));
  assert.deepEqual(out.map(item => item.id).sort(), ['asf-calendar-closed', 'c', 'x']);
  const card = out.find(item => item.id === 'asf-calendar-closed');
  assert.equal(card.windowStatus, 'مغلق');
  assert.deepEqual(card.summaryOf, ['a', 'b']);
  // One grant still open in the calendar: nothing collapses.
  const open = [grant('a', 'منحة البرامج والمشاريع', 'مفتوح'), grant('b', 'منحة المصروفات التشغيلية')];
  assert.equal(t.collapseClosedAsfGrants(open, new Set()).length, 2);
});

test('treatment grants rank as health care; grant-round announcements as project funding', () => {
  const health = t.enrichQalbiFit({ title: 'منتج الخدمات الصحية', excerpt: 'تمكين المرضى غير القادرين على العلاج عبر الجمعيات الصحية' });
  assert.equal(health.fitCategory, 'العلاج والرعاية الصحية');
  assert.equal(health.fitPriority, 1);
  const round = t.enrichQalbiFit({ title: 'مؤسسة تعلن بدء استقبال طلبات المنح للفترة الأولى', excerpt: 'طلبات المنح لشركائها من الجهات الخيرية' });
  assert.equal(round.fitCategory, 'تمويل المشاريع');
  const award = t.enrichQalbiFit({ title: 'جائزة العاملين مع الشباب تفتح باب استقبال المشاركات', excerpt: '' });
  assert.equal(award.fitCategory, 'جوائز ومسابقات');
});

test('window status: negated open wording is closed; conflicting open and closed wording needs a check', () => {
  assert.equal(t.windowStatusFromText('التقديم غير متاح حاليًا'), 'مغلق');
  assert.equal(t.windowStatusFromText('المنصة لا تستقبل الطلبات في الوقت الحالي'), 'مغلق');
  assert.equal(t.windowStatusFromText('التقديم مغلق · الخدمات المتاحة · الرئيسية'), 'يحتاج تحقق');
  assert.equal(t.windowStatusFromText('باب التقديم مفتوح حتى نفاد المخصص'), 'مفتوح');
  assert.equal(t.windowStatusFromText('منحة البرامج الصحية'), 'يحتاج تحقق');
  const state = t.emptyState();
  t.recordOpportunity(state, source(), { title: 'منحة دعم البرامج الصحية للجمعيات', url: 'https://donor.example/c', excerpt: 'فتح باب التقديم على منحة الدعم، والتقديم غير متاح حاليًا بعد اكتمال العدد' }, { currentOpen: true });
  assert.equal(Object.values(state.opportunities)[0].windowStatus, 'مغلق');
});

test('explicit deadline is the first date after the cue (or a range end), not a later results date', () => {
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم 15 ديسمبر 2026 وتعلن النتائج 30 يناير 2027'), '2026-12-15');
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم من 2026-11-01 إلى 2026-12-20'), '2026-12-20');
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم 31.12.2026'), '2026-12-31', 'dotted dates are not cut at the dot');
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم ۲۰۲۶/۱۲/۱۰'), '2026-12-10', 'Persian digits and YYYY/MM/DD');
  assert.equal(t.extractExplicitDeadline('آخر موعد للتقديم ٢٠/٠٦/١٤٤٨هـ الموافق ١١-١٢-٢٠٢٦م'), '2026-12-11', 'only the Gregorian date is used');
  assert.deepEqual(t.datesIn('آخر موعد 20/06/1448هـ و1448-06-20'), [], 'this reader is for Gregorian dates only');
});

test('a deadline stated only in Hijri is converted, and the card keeps the words it came from', () => {
  const now = text => t.readDeadline(text);
  assert.deepEqual(now('آخر موعد للتقديم ٢٥ رجب ١٤٤٨هـ'), { deadline: '2027-01-03', hijri: '25 رجب 1448هـ' });
  assert.deepEqual(now('تُستقبل المشاريع خلال الفترة من 1 إلى 9 جمادى الآخرة 1448هـ'), { deadline: '2026-11-19', hijri: '9 جمادى الآخرة 1448هـ' });
  assert.deepEqual(now('آخر موعد للتقديم 25/07/1448هـ، الموافق 04/01/2027م'), { deadline: '2027-01-04', hijri: null }, 'a stated Gregorian date wins');
  assert.equal(t.yearlessDeadline('آخر موعد للتقديم 25 رجب'), '25 رجب', 'a year is never guessed');
  const record = date => { const state = t.emptyState(); t.recordOpportunity(state, source(), { title: 'منحة دعم مبادرات صحة القلب', url: 'https://donor.example/h', excerpt: `فتح باب التقديم على منحة الدعم والتقديم مفتوح، آخر موعد للتقديم ${date}` }, { currentOpen: true }); return Object.values(state.opportunities)[0]; };
  const item = record('20/06/1470هـ');
  assert.match(item.deadline, /^2048-/);
  assert.deepEqual([item.deadlineHijri, item.windowStatus], ['20/06/1470هـ', 'مفتوح']);
  assert.match(item.deadlineBasis, /محوّل/);
});

test('a Hijri deadline without an exact day leaves the window for a human check', () => {
  const text = 'فتح باب التقديم على منحة الدعم والتقديم مفتوح، آخر موعد للتقديم نهاية رجب 1470هـ', state = t.emptyState();
  assert.equal(t.hasHijriOnlyDeadline(text), true);
  t.recordOpportunity(state, source(), { title: 'منحة دعم مبادرات صحة القلب', url: 'https://donor.example/h', excerpt: text }, { currentOpen: true });
  const item = Object.values(state.opportunities)[0];
  assert.deepEqual([item.deadline, item.deadlineHijri, item.windowStatus], [null, null, 'يحتاج تحقق']);
  assert.match(item.evidence, /هجري/);
});

test('old-year titles are skipped only when no current year is named; the year is Riyadh\'s', () => {
  const now = new Date('2026-12-31T22:00:00Z'); // already 1 Jan 2027 in Riyadh
  assert.equal(t.hasOldExplicitYear('منحة المشاريع 2026', now), true);
  assert.equal(t.hasOldExplicitYear('دورة المنح 2026-2027', now), false);
  assert.equal(t.hasOldExplicitYear('دورة المنح ٢٠٢٧', now), false);
  assert.equal(t.hasOldExplicitYear('دورة المنح 2025-2026', new Date('2026-06-01T00:00:00Z')), false);
});

test('site navigation links next to a grant announcement are not candidates and raise no alert', () => {
  const html = '<nav><a href="/">الرئيسية</a> <a href="/contact">اتصل بنا</a></nav><div><a href="/news/7">فتح باب التقديم على منح دعم البرامج الصحية</a> للجمعيات</div><a href="/login">تسجيل الدخول</a>';
  const links = t.linksIn(html, 'https://donor.example/news');
  assert.ok(links.filter(link => t.isOpportunity(`${link.title} ${link.excerpt}`)).length > 1, 'the nearby text alone would match');
  assert.deepEqual(t.candidateLinks(links).map(link => link.url), ['https://donor.example/news/7']);
  const alerts = [];
  monitor.setNewOpportunityHandler(item => alerts.push(item.title));
  try {
    const state = t.emptyState();
    t.recordOpportunity(state, source(), { title: 'اتصل بنا', url: 'https://donor.example/contact', excerpt: 'تواصل' }, { currentOpen: true });
    t.recordOpportunity(state, source(), { title: 'فتح باب التقديم على منح دعم البرامج الصحية', url: 'https://donor.example/news/7', excerpt: 'فتح باب التقديم على منح دعم البرامج الصحية' }, { currentOpen: true });
    assert.deepEqual(alerts, ['فتح باب التقديم على منح دعم البرامج الصحية']);
  } finally { monitor.setNewOpportunityHandler(null); }
});

test('repeated reads of a corrupt state file keep one recovery copy, not one per read', async () => {
  const before = name => name.startsWith('opportunity-monitor.json.corrupt-');
  for (const name of fs.readdirSync(DATA_DIR).filter(before)) fs.unlinkSync(path.join(DATA_DIR, name));
  fs.writeFileSync(t.STATE_FILE, '{still broken');
  for (let i = 0; i < 5; i++) await t.readState();
  const copies = fs.readdirSync(DATA_DIR).filter(before);
  assert.equal(copies.length, 1);
  assert.equal(fs.readFileSync(path.join(DATA_DIR, copies[0]), 'utf8'), '{still broken');
  fs.unlinkSync(t.STATE_FILE);
});

function mockFetch(pages) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    url = String(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    const page = pages[url];
    if (!page) return new Response('', { status: 404 });
    return new Response(page.body, { status: 200, headers: page.headers || { 'content-type': 'text/html; charset=utf-8' } });
  };
  return () => { globalThis.fetch = original; };
}

test('fetchPage decodes windows-1256 pages and accepts upper-case content types', async () => {
  const restore = mockFetch({
    'https://cp1256.example/news': { body: Buffer.from([0xE3, 0xE4, 0xCD]), headers: { 'content-type': 'Text/HTML; Charset=windows-1256' } },
  });
  try {
    const page = await t.fetchPage('https://cp1256.example/news');
    assert.equal(page.html, 'منح');
  } finally { restore(); }
});

test('announcement pages: an award portal "تقدم للمسار" entity track is found as the application link', async () => {
  const restore = mockFetch({
    'https://award-src.example/news/1': { body: '<h1>جائزة التميز للجمعيات الصحية</h1><p>جائزة التميز للجمعيات الصحية فتح باب الترشيح</p><a href="https://myaward.example/">بوابة الجائزة للتسجيل</a>' },
    'https://myaward.example/': { body: '<a href="https://myaward.example/tracks/3">تقدم للمسار</a>' },
  });
  try {
    const result = await t.inspectAnnouncement({ url: 'https://award-src.example/' }, { title: 'جائزة التميز للجمعيات الصحية', url: 'https://award-src.example/news/1' });
    assert.equal(result.applicationUrl, 'https://myaward.example/tracks/3');
  } finally { restore(); }
});

test('donation permit expiry is judged on the Riyadh date, not the UTC date', async () => {
  const restore = mockFetch({ 'https://es.ncnp.gov.sa/clds/17835': { body: '<p>تاريخ الانتهاء: 2026-12-08</p>' } });
  test.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T22:00:00Z') }); // 01:00 on 9 Dec in Riyadh
  try {
    await monitor.runMonitor(['qalbi-permit-main']);
  } finally { test.mock.timers.reset(); restore(); }
  const permit = (await monitor.getStatus()).sources.find(item => item.id === 'qalbi-permit-main');
  assert.equal(permit.permitExpiryDate, '2026-12-08');
  assert.equal(permit.permitStatus, 'منتهٍ بحسب تاريخ الانتهاء');
});

test('funder sites broken on their side go to manual review with the reason, whichever record points at them', () => {
  const monitor = require('../monitor');
  const sources = monitor.buildSources([
    { id: 901, 'الجهة': 'جهة أ', 'رابط مصدر الرصد': 'https://www.s-alsadlan.com/' },
    { id: 902, 'الجهة': 'جهة ب', 'رابط مصدر الرصد': 'https://abh.org.sa/' },
    { id: 903, 'الجهة': 'جهة ج', 'رابط مصدر الرصد': 'https://working-funder.example/' },
  ], {});
  const by = id => sources.find(s => s.id === `donor-${id}`);
  assert.equal(by(901).manualOnly, true); assert.match(by(901).manualReason, /ENOTFOUND/);
  assert.equal(by(902).manualOnly, true); assert.match(by(902).manualReason, /robots/);
  assert.equal(by(903).manualOnly, false);
});

test('review item 16: a blocked or empty page is a failed check, a normal page is not', () => {
  const { pageLooksBlocked } = monitor._test;
  assert.match(pageLooksBlocked('<html><title>Just a moment...</title><div id="challenge-platform"></div></html>'), /حجب/);
  assert.match(pageLooksBlocked('<html><body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript></body></html>'), /حجب|فارغة/);
  assert.match(pageLooksBlocked('<html><body><div id="app"></div></body></html>'), /فارغة/);
  const real = `<html><body><h1>المنح</h1><p>${'تعلن المؤسسة عن فتح باب التقديم على منح البرامج الصحية للجمعيات المسجلة. '.repeat(4)}</p><a href="/a">أ</a><a href="/b">ب</a><a href="/c">ج</a></body></html>`;
  assert.equal(pageLooksBlocked(real), '');
});

test('a short ordinary page whose contact form or scripts mention a captcha is read, not reported as blocked', () => {
  const { pageLooksBlocked } = monitor._test;
  const menu = Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">قسم ${i}</a>`).join(' ');
  const body = `<h1>مسار الدعم الطبي</h1>${menu}<p>${'تدعم المؤسسة علاج المرضى المحتاجين. '.repeat(6)}</p>`;
  for (const extra of [
    '<script src="https://www.google.com/recaptcha/api.js"></script><div class="g-recaptcha"></div>',
    '<canvas id="captcha">captcha text</canvas>',
    '<script>var u="/cdn-cgi/challenge-platform/scripts/jsd/main.js"</script>',
    '<noscript>Please enable JavaScript in your browser to complete this form.</noscript>',
  ]) assert.equal(pageLooksBlocked(`<html><title>مؤسسة</title><body>${body}${extra}</body></html>`), '', extra);
  // Real interstitials are still caught, whatever they link to.
  assert.match(pageLooksBlocked(`<html><title>Attention Required! | Cloudflare</title><body>${menu} Sorry, you have been blocked</body></html>`), /حجب/);
  assert.match(pageLooksBlocked(`<html><title>تحقق</title><body><p>${'أكمل التحقق للمتابعة إلى الموقع. '.repeat(8)}</p><div class="g-recaptcha"></div></body></html>`), /حجب/);
});

test('an official address that moved is watched at its new host; a dead one is not replaced by a guess', () => {
  const sources = monitor.buildSources([
    { id: 911, 'الجهة': 'جهة أ', 'رابط مصدر الرصد': 'https://sasref.com.sa/care/social-responsibility.html' },
    { id: 912, 'الجهة': 'جهة ب', 'رابط مصدر الرصد': 'https://csr.gov.sa/' },
    { id: 913, 'الجهة': 'جهة ج', 'رابط مصدر الرصد': 'https://alibrahimfoundation.com/' },
    { id: 914, 'الجهة': 'جهة د', 'رابط مصدر الرصد': 'https://partner.ehsan.sa/' },
  ], {});
  const by = id => sources.find(s => s.id === `donor-${id}`);
  assert.equal(by(911).url, 'https://www.sasref.com.sa/care/social-responsibility.html'); assert.equal(by(911).manualOnly, false);
  assert.equal(by(912).url, 'https://csr.sdp.gov.sa/'); assert.equal(by(912).manualOnly, true);
  assert.equal(by(913).url, 'https://alibrahimfoundation.com/'); assert.equal(by(913).manualOnly, true);
  assert.equal(by(914).manualOnly, false);
});
