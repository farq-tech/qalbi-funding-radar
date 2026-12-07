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
  assert.match(blocked.error, /robots\.txt/);
  assert.equal(down.lastResult, 'error');
  assert.match(down.error, /HTTP 503/);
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
