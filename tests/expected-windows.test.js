'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedWindows, reminderStage } = require('../lib/expected-windows');
const focus = require('../lib/focus');

const funder = (id, name, site) => ({ id, name, fit: { level: 'low' }, study: { officialSite: site, cycle: '' } });
const funders = [funder(300, 'الماجد', 'https://almajed.org.sa/'), funder(72, 'أوقاف الماجد', 'https://www.almajed.org.sa/'), funder(156, 'شربتلي', 'https://hasfound.org/'), funder(9, 'جهة أخرى', 'https://example.org/')];

test('expected windows: the next one per website, across the new year, and none for unlisted funders', () => {
  assert.deepEqual(expectedWindows(funders, '2026-12-28').map(w => [w.id, w.from, w.opensIn]), [[300, '2027-01-04', 7], [156, '2027-09-01', 247]]);
  assert.equal(expectedWindows(funders, '2027-01-15')[0].opensIn, -11, 'still inside the window on its last day');
  assert.equal(expectedWindows(funders, '2027-01-16')[0].from, '2027-05-25');
});

test('reminders fall due once in 60-15 days and once in 14-0 days', () => {
  assert.deepEqual([61, 60, 15, 14, 0, -1].map(reminderStage), [null, 60, 60, 14, 14, null]);
});

test('an expected window reaches the calendar and today\'s steps, always marked as not announced', () => {
  const cal = focus.calendar({ funders, today: '2026-12-28' });
  assert.deepEqual(cal.events.map(e => [e.date, e.kind]), [['2027-01-04', 'نافذة متوقعة، لم تُعلن']]);
  const steps = focus.todaySteps({ expected: cal.expected, today: '2026-12-28' });
  assert.equal(steps.length, 1);
  assert.match(steps[0].why, /متوقعة ولم تُعلن/);
  assert.equal(focus.todaySteps({ expected: cal.expected, apps: [{ funder: 'الماجد', status: 'قيد التجهيز', stage: 'preparing' }], today: '2026-12-28' }).filter(s => s.kind === 'expected').length, 0, 'a funder already being applied to is not repeated');
});
