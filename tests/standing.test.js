'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { funderStanding, countStanding, KEYS } = require('../lib/standing');

const today = '2026-12-09';
const study = (over = {}) => ({ openNow: 'unclear', channel: 'غير معلن', siteStatus: 'ok', officialSite: 'https://f.example.org/', checkedAt: '2026-12-08', ...over });
const key = args => funderStanding({ today, ...args }).key;

test('an official channel in the study means apply, with its source and date', () => {
  for (const channel of ['portal', 'form', 'email', 'letter']) assert.equal(key({ study: study({ channel }) }), 'apply');
  const s = funderStanding({ today, study: study({ channel: 'portal' }) });
  assert.equal(s.source, 'دراسة الموقع الرسمي');
  assert.equal(s.checkedAt, '2026-12-08');
  assert.match(s.reason, /بوابة إلكترونية/);
});

test('closed beats a channel: study says not open, channel closed, past deadline, team closed or seasonal', () => {
  assert.equal(key({ study: study({ channel: 'portal', openNow: 'no' }) }), 'closed');
  assert.equal(key({ study: study({ channel: 'closed' }) }), 'closed');
  assert.equal(key({ donor: { 'الموعد النهائي': '2026-12-01' }, study: study({ channel: 'portal' }) }), 'closed');
  const team = status => ({ 'آخر تحقق بواسطة الجمعية': 'سارة', 'آخر تحقق': '2026-12-01', 'نافذة مفتوحة الآن؟': status });
  assert.equal(key({ donor: team('لا'), study: study({ channel: 'portal' }) }), 'closed');
  assert.equal(key({ donor: team('موسمي'), study: study({ channel: 'portal' }) }), 'closed');
  // a team check older than 30 days does not count
  assert.equal(key({ donor: { ...team('لا'), 'آخر تحقق': '2026-10-01' }, study: study({ channel: 'portal' }) }), 'apply');
});

test('a working site without a published channel is contact; a site that is missing, dead, parked or not theirs is nosite', () => {
  assert.equal(key({ study: study() }), 'contact');
  for (const siteStatus of ['unreachable', 'parked', 'not-official', 'redirected-to-other']) assert.equal(key({ study: study({ siteStatus }) }), 'nosite');
  assert.equal(key({ study: study({ officialSite: null }) }), 'nosite');
  assert.equal(key({ study: study({ siteStatus: 'parked', channel: 'portal' }) }), 'nosite');
});

test('without a study: the team link means apply; a monitored site means contact; otherwise nosite', () => {
  assert.equal(key({ donor: { 'رابط التقديم': 'https://apply.example.org/' } }), 'apply');
  assert.equal(key({ monitorStatus: 'monitored' }), 'contact');
  for (const monitorStatus of ['no-site', 'social-only', 'needs-fix', '']) assert.equal(key({ monitorStatus }), 'nosite');
});

test('a fresh team check of an open window with a link is apply, credited to the team', () => {
  const s = funderStanding({ today, donor: { 'آخر تحقق بواسطة الجمعية': 'سارة', 'آخر تحقق': '2026-12-05', 'نافذة مفتوحة الآن؟': 'نعم', 'رابط التقديم': 'https://apply.example.org/' }, study: study() });
  assert.equal(s.key, 'apply');
  assert.match(s.source, /سارة/);
});

test('every funder lands in exactly one bucket, so the counts add up', () => {
  const items = [study({ channel: 'portal' }), study({ openNow: 'no' }), study(), study({ siteStatus: 'parked' }), null].map(st => funderStanding({ today, study: st }));
  const counts = countStanding(items);
  assert.deepEqual(Object.keys(counts), KEYS);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), items.length);
});
