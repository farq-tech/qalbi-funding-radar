'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-change-'));
process.env.LOG_SILENT = '1';
process.env.MONITOR_DISABLED = '1';
const monitor = require('../monitor');
const siteStudy = require('../lib/site-study');
const t = monitor._test;

const page = body => `<html><body><nav>الرئيسية</nav><main>${body}</main><footer>جميع الحقوق محفوظة 2026</footer></body></html>`;
const source = { id: 'donor-9', name: 'مؤسسة تجريبية', url: 'https://example.org/grants', priority: true, donorId: 9 };

test('the first check only sets a baseline: no change is reported', () => {
  const state = {}, prior = {};
  assert.equal(t.noteChange(state, source, prior, page('<p>تستقبل المؤسسة طلبات المنح عبر البوابة.</p>'), []), null);
  assert.ok(prior.relevantHash);
  assert.equal(Object.keys(state.changes || {}).length, 0);
});

test('a page whose unrelated text changes (date, counter) is not a change', () => {
  const state = {}, prior = {};
  t.noteChange(state, source, prior, page('<p>تستقبل المؤسسة طلبات المنح عبر البوابة.</p><p>عدد الزوار 1200</p>'), []);
  assert.equal(t.noteChange(state, source, prior, page('<p>تستقبل المؤسسة طلبات المنح عبر البوابة.</p><p>عدد الزوار 1350</p>'), []), null);
});

test('new grant text goes to «تحتاج تحقق» with the source, date and the new sentence; repeated runs do not duplicate it', () => {
  const state = {}, prior = { monitorLinks: [{ title: 'من نحن', url: 'https://example.org/about' }] };
  t.noteChange(state, source, prior, page('<p>تستقبل المؤسسة طلبات المنح عبر البوابة.</p>'), []);
  const links = [{ title: 'من نحن', url: 'https://example.org/about' }, { title: 'فتح باب التقديم على منح 2027', url: 'https://example.org/grants/2027' }];
  const change = t.noteChange(state, source, prior, page('<p>تستقبل المؤسسة طلبات المنح عبر البوابة.</p><p>تعلن المؤسسة فتح باب التقديم على المنح الصحية لعام 2027.</p>'), links);
  assert.ok(change);
  assert.equal(change.status, 'تحتاج تحقق');
  assert.equal(change.sourceName, 'مؤسسة تجريبية');
  assert.equal(change.url, 'https://example.org/grants');
  assert.ok(change.detectedAt);
  assert.ok(change.priority);
  assert.deepEqual(change.added, ['تعلن المؤسسة فتح باب التقديم على المنح الصحية لعام 2027.']);
  assert.deepEqual(change.newLinks.map(l => l.url), ['https://example.org/grants/2027']);
  assert.equal(Object.keys(state.changes).length, 1);
});

test('national platforms and fund pages are priority sources; manual sources never are', () => {
  const list = monitor.buildSources([], {});
  const byId = Object.fromEntries(list.map(s => [s.id, s]));
  for (const id of ['asf-calendar', 'ehsan-news', 'ehsan-partners', 'awqaf-news', 'waqfy-entity', 'health-endowment']) assert.equal(byId[id]?.priority, true, id);
  assert.equal(byId['othaim-support'].priority, false);
  assert.equal(byId['news-watch'].priority, undefined);
});

test('a verified grants page from the official-site check is watched instead of the home page', () => {
  const study = siteStudy.normalizeStudy({ no: '1', name: 'س', check_status: 'ok', basis_url: 'https://example.org/grants', application_url: 'https://portal.example.org/apply', checked_at: '2026-12-13' });
  assert.equal(study.monitorUrl, 'https://example.org/grants');
  const failed = siteStudy.normalizeStudy({ no: '1', name: 'س', check_status: 'failed', basis_url: 'https://example.org/grants', checked_at: '2026-12-13' });
  assert.equal(failed.monitorUrl, null);
});

test('an application period written as a range closes on its last end date (two-phase call)', () => {
  const x = 'أعلنت المؤسسة عن بدء استقبال طلبات المنح. تبدأ المرحلة الأولى بتحديث بيانات الجهات خلال الفترة من 21 إلى 30 جمادى الأولى 1448هـ، الموافق 1 إلى 10 نوفمبر 2026م، وذلك من خلال منصة مانح. فيما تبدأ المرحلة الثانية، والمخصصة لاستقبال طلبات المشاريع، خلال الفترة من 1 إلى 9 جمادى الآخرة 1448هـ، الموافق 11 إلى 19 نوفمبر 2026م.';
  assert.equal(t.extractExplicitDeadline(x), '2026-11-19');
  assert.equal(t.extractExplicitDeadline('نُشر الخبر في 2026-11-01 عن برنامج المنح'), null);
});

test('a PDF basis page is not watched (the monitor reads web pages); the next page is used', () => {
  const study = siteStudy.normalizeStudy({ no: '1', name: 'س', check_status: 'ok', basis_url: 'https://example.org/policy.pdf', official_site: 'https://example.org/', checked_at: '2026-12-13' });
  assert.equal(study.monitorUrl, 'https://example.org/');
});

test('a source page that is itself a grants announcement is recognised with its title and publish date', () => {
  const a = t.pageAnnouncement('<html><body><h1>مؤسسة س الأهلية تطلق التسجيل في بوابة المنح الجديدة</h1><p>16/11/2026</p><p>أطلقت المؤسسة بوابة المنح، وتدعو الجهات غير الربحية إلى التسجيل. موعد استقبال الطلبات سيُعلن لاحقًا.</p></body></html>');
  assert.equal(a.title, 'مؤسسة س الأهلية تطلق التسجيل في بوابة المنح الجديدة');
  assert.equal(a.publishedOn, '2026-11-16');
  assert.equal(t.extractExplicitDeadline(a.text), null);
  assert.equal(t.pageAnnouncement('<html><body><h1>من نحن</h1><p>مؤسسة خيرية تدعم المجتمع</p></body></html>'), null);
  assert.equal(t.pageAnnouncement('<html><body><h1>المؤسسة تحتفي بيوم التطوع</h1><p>منح المتطوعين شهادات</p></body></html>'), null);
});

test('named HTML entities in announcement text are decoded', () => {
  const a = t.pageAnnouncement('<html><body><h1>المؤسسة تطلق التسجيل في بوابة المنح &laquo;أثر&raquo;</h1><p>الرياض &ndash; أعلنت المؤسسة.</p></body></html>');
  assert.match(a.title, /«أثر»/);
  assert.doesNotMatch(a.excerpt, /&ndash;|&laquo;/);
});
