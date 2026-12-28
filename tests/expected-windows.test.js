'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedWindows, reminderStage, reminderMessage } = require('../lib/expected-windows');
const focus = require('../lib/focus');

const funder = (id, name, site) => ({ id, name, fit: { level: 'low' }, study: { officialSite: site, cycle: '' } });
const funders = [funder(300, 'الماجد', 'https://almajed.org.sa/'), funder(72, 'أوقاف الماجد', 'https://www.almajed.org.sa/'), funder(156, 'شربتلي', 'https://hasfound.org/'), funder(9, 'جهة أخرى', 'https://example.org/')];

test('expected windows: linked to the radar\'s record by website, from the log and from the funder\'s own rule', () => {
  const list = expectedWindows(funders, '2026-12-28');
  assert.deepEqual(list.filter(w => [300, 72].includes(w.id)).map(w => [w.id, w.from]), [[300, '2027-05-25'], [300, '2027-12-27']], 'the round open now moves to next year');
  assert.deepEqual(list.filter(w => w.id === 156).map(w => [w.from, w.opensIn]), [['2027-09-01', 247]]);
  assert.equal(list.filter(w => w.id === 9).length, 0);
  assert.ok(list.length > 70, 'funders without a record here are kept');
  assert.ok(list.every(w => w.to >= '2026-12-28' && w.href && w.strength && w.basis));
});

test('reminders fall due once in 60-15 days and once in 14-0 days', () => {
  assert.deepEqual([61, 60, 15, 14, 0, -1].map(reminderStage), [null, 60, 60, 14, 14, null]);
});

test('an expected window reaches the calendar and today\'s steps, always marked as not announced', () => {
  const rounds = [{ id: 'a', funder: 'الماجد', from: '2026-01-04', to: '2026-01-15', url: 'https://almajed.org.sa/' }];
  const cal = focus.calendar({ funders, today: '2026-12-28', rounds });
  assert.deepEqual(cal.events.map(e => [e.date, e.kind, e.title]), [['2027-01-04', 'نافذة متوقعة، لم تُعلن', 'سعد وعبدالعزيز الموسى الخيرية'], ['2027-01-04', 'نافذة متوقعة، لم تُعلن', 'الماجد']].sort((a, b) => cal.events.findIndex(e => e.title === a[2]) - cal.events.findIndex(e => e.title === b[2])));
  const expected = cal.expected.filter(w => w.name === 'الماجد');
  const steps = focus.todaySteps({ expected, today: '2026-12-28' });
  assert.equal(steps.length, 1);
  assert.match(steps[0].why, /متوقعة ولم تُعلن/);
  assert.equal(focus.todaySteps({ expected, apps: [{ funder: 'الماجد', status: 'قيد التجهيز', stage: 'preparing' }], today: '2026-12-28' }).filter(s => s.kind === 'expected').length, 0, 'a funder already being applied to is not repeated');
});

test('windows that reach a stage together make one phone message', () => {
  const list = expectedWindows([], '2026-12-28');
  assert.match(reminderMessage(list.slice(0, 1)).title, /نافذة متوقعة: /);
  const many = reminderMessage(list.slice(0, 12));
  assert.equal(many.title, 'نوافذ منح متوقعة: 12');
  assert.match(many.body, /ولم تُعلن بعد/);
});
