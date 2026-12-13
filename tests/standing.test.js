'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { funderStanding, countStanding, KEYS } = require('../lib/standing');

const today = '2026-12-09';
const study = (over = {}) => ({ openNow: 'unclear', channel: 'غير معلن', siteStatus: 'ok', officialSite: 'https://f.example.org/', checkedAt: '2026-12-08', ...over });
const key = args => funderStanding({ today, ...args }).key;

test('apply only when the official site says applying is open now, with a channel; the source and date go with it', () => {
  for (const channel of ['portal', 'form', 'email', 'letter']) assert.equal(key({ study: study({ channel, applicationStatus: 'open' }) }), 'apply');
  const s = funderStanding({ today, study: study({ channel: 'portal', openNow: 'yes' }) });
  assert.equal(s.key, 'apply');
  assert.equal(s.source, 'من الموقع الرسمي');
  assert.equal(s.checkedAt, '2026-12-08');
  assert.match(s.reason, /بوابة إلكترونية/);
});

test('a portal alone is not an open door: a channel with no stated window is contact, and says why', () => {
  for (const channel of ['portal', 'form', 'email', 'letter']) assert.equal(key({ study: study({ channel }) }), 'contact');
  assert.match(funderStanding({ today, study: study({ channel: 'portal' }) }).reason, /لا يعلن أن التقديم مفتوح/);
  assert.equal(key({ study: study({ channel: 'portal', applicationStatus: 'open', checkStatus: 'failed' }) }), 'contact');
});

test('until the automatic check works, an open funder is not shown as open; its official answer stays in the reason', () => {
  const s = funderStanding({ today, study: study({ channel: 'portal', applicationStatus: 'open' }), openVisible: false });
  assert.equal(s.key, 'contact'); assert.equal(s.hiddenOpen, true); assert.match(s.reason, /بعد أن يعمل الفحص الآلي/);
});

test('closed beats a channel: study says not open or seasonal, channel closed, past deadline, team closed or seasonal', () => {
  assert.equal(key({ study: study({ channel: 'portal', openNow: 'no' }) }), 'closed');
  assert.equal(key({ study: study({ channel: 'portal', applicationStatus: 'seasonal', cycle: 'الربع الأول من كل عام' }) }), 'closed');
  assert.match(funderStanding({ today, study: study({ channel: 'portal', applicationStatus: 'seasonal', cycle: 'الربع الأول من كل عام' }) }).reason, /موسمي: الربع الأول/);
  assert.equal(key({ study: study({ channel: 'closed' }) }), 'closed');
  assert.equal(key({ donor: { 'الموعد النهائي': '2026-12-01' }, study: study({ channel: 'portal', applicationStatus: 'open' }) }), 'closed');
  const team = status => ({ 'آخر تحقق بواسطة الجمعية': 'سارة', 'آخر تحقق': '2026-12-01', 'نافذة مفتوحة الآن؟': status });
  assert.equal(key({ donor: team('لا'), study: study({ channel: 'portal', applicationStatus: 'open' }) }), 'closed');
  assert.equal(key({ donor: team('موسمي'), study: study({ channel: 'portal', applicationStatus: 'open' }) }), 'closed');
  // a team check older than 30 days does not count
  assert.equal(key({ donor: { ...team('لا'), 'آخر تحقق': '2026-10-01' }, study: study({ channel: 'portal', applicationStatus: 'open' }) }), 'apply');
});

test('a working site without a published channel is contact; a site that is missing, dead, parked or not theirs is nosite', () => {
  assert.equal(key({ study: study() }), 'contact');
  for (const siteStatus of ['unreachable', 'parked', 'not-official', 'redirected-to-other']) assert.equal(key({ study: study({ siteStatus }) }), 'nosite');
  assert.equal(key({ study: study({ officialSite: null }) }), 'nosite');
  assert.equal(key({ study: study({ siteStatus: 'parked', channel: 'portal' }) }), 'nosite');
});

test('without a study: a team link alone is contact (its window is unknown); a monitored site means contact; otherwise nosite', () => {
  assert.equal(key({ donor: { 'رابط التقديم': 'https://apply.example.org/' } }), 'contact');
  assert.equal(key({ monitorStatus: 'monitored' }), 'contact');
  for (const monitorStatus of ['no-site', 'social-only', 'needs-fix', '']) assert.equal(key({ monitorStatus }), 'nosite');
});

test('a fresh team check of an open window with a link is apply, credited to the team', () => {
  const s = funderStanding({ today, donor: { 'آخر تحقق بواسطة الجمعية': 'سارة', 'آخر تحقق': '2026-12-05', 'نافذة مفتوحة الآن؟': 'نعم', 'رابط التقديم': 'https://apply.example.org/' }, study: study() });
  assert.equal(s.key, 'apply');
  assert.match(s.source, /سارة/);
});

test('every funder lands in exactly one bucket, so the counts add up', () => {
  const items = [study({ channel: 'portal', applicationStatus: 'open' }), study({ openNow: 'no' }), study(), study({ siteStatus: 'parked' }), null].map(st => funderStanding({ today, study: st }));
  const counts = countStanding(items);
  assert.deepEqual(Object.keys(counts), KEYS);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), items.length);
});
