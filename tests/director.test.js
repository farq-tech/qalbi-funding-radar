'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { directorView, teamActivity } = require('../lib/director');

const today = '2026-12-11';
const facts = { licenceStatus: 'ساري', auditedYear: '2025', bankAccount: 'نعم' };
const funder = (id, extra = {}) => ({ id, name: `جهة ${id}`, registration: 'غير معروف', fit: { level: 'high', score: 70 }, standing: { key: 'apply' }, study: { treatment: 'yes' }, verification: { verified: true, reasons: [] }, ...extra });

test('empty records: road starts at the profile, warnings say so, nothing is claimed done', () => {
  const d = directorView({ today });
  assert.equal(d.current, 0);
  assert.equal(d.roadDone, 0);
  assert.ok(d.warnings.some(w => w.title === 'ملف الجاهزية غير مكتمل'));
  assert.ok(d.warnings.some(w => w.title === 'لا نشاط مسجل للفريق'));
  assert.equal(d.week[0].href, '/needs.html#qalbi-profile');
});

test('road moves on only with records; a received grant completes it', () => {
  const apps = [{ funder: 'جهة 1', stage: 'accepted', received: 20000 }, { funder: 'جهة 2', stage: 'sent', date: '2026-12-01', requested: 1 }, { funder: 'جهة 3', stage: 'preparing' }];
  const d = directorView({ today, profile: { facts }, documents: [{ id: 'd' }], funders: [funder(1, { registration: 'شريك معتمد' })], apps, activity: [{ at: '2026-12-10T08:00:00Z', type: 'task' }] });
  assert.equal(d.current, -1);
  assert.equal(d.roadDone, d.road.length);
});

test('warnings: silent application, overdue follow-up, unpriced; high first', () => {
  const apps = [{ funder: 'أ', stage: 'sent', date: '2026-09-01' }, { funder: 'ب', stage: 'review', date: '2026-12-01', nextFollowup: '2026-12-05', requested: 5 }];
  const d = directorView({ today, profile: { facts }, apps, activity: [{ at: '2026-12-10T08:00:00Z', type: 'task' }] });
  const titles = d.warnings.map(w => w.title);
  assert.ok(titles.includes('1 طلب بلا رد منذ أكثر من 60 يومًا'));
  assert.ok(titles.includes('1 متابعة متأخرة'));
  assert.ok(titles.includes('1 طلب بلا مبلغ مسجل'));
  const firstMedium = d.warnings.findIndex(w => w.level === 'medium');
  assert.ok(d.warnings.slice(firstMedium).every(w => w.level === 'medium'));
});

test('team activity ignores backups and Qalbi sync', () => {
  const a = teamActivity([{ at: '2026-12-10T00:00:00Z', type: 'backup' }, { at: '2026-12-10T00:00:00Z', type: 'need', action: 'qalbi-case' }, { at: '2026-12-01T00:00:00Z', type: 'task' }]);
  assert.equal(a.length, 1);
});

test('week: open treatment funders not yet applied to, then relationship calls; reality counts add up', () => {
  const funders = [funder(1), funder(2, { standing: { key: 'contact' } }), funder(3, { study: { health: 'yes' }, standing: { key: 'nosite' } })];
  const d = directorView({ today, profile: { facts }, funders, activity: [{ at: '2026-12-10T08:00:00Z', type: 'task' }], monitored: [{ firstSeen: '2026-12-09T00:00:00Z' }] });
  assert.ok(d.week.some(w => w.text === 'قدّم إلى جهة 1'));
  assert.ok(d.week.some(w => w.text === 'اتصل بـجهة 2'));
  assert.equal(d.reality.apply + d.reality.contact + d.reality.nosite, funders.length);
  assert.ok(d.week.length <= 5);
});

test('pre-mortem: a suitable funder whose site keeps refusing the monitor is flagged, on Today and for the director', () => {
  const { todaySteps } = require('../lib/focus');
  const f = { id: 9, name: 'جمعية س', fit: { level: 'high', score: 70 }, standing: { key: 'contact' }, monitor: { status: 'monitored', failures: 3, lastError: 'HTTP 403' } };
  const steps = todaySteps({ funders: [f], today });
  assert.ok(steps.some(s => s.kind === 'monitor' && s.href === '/organization.html?id=9'));
  const d = directorView({ today, profile: { facts }, funders: [f], activity: [{ at: '2026-12-10T08:00:00Z', type: 'task' }] });
  assert.ok(d.warnings.some(w => w.title === 'الرصد الآلي متوقف لـجمعية س'));
  assert.equal(todaySteps({ funders: [{ ...f, monitor: { ...f.monitor, failures: 2 } }], today }).filter(s => s.kind === 'monitor').length, 0);
});

test('an unverified funder is still listed, but not counted as open, and comes after verified ones', () => {
  const unverified = funder(9, { verification: { verified: false, reasons: [{ key: 'not-reviewed', text: 'لم يعتمدها مراجع من الفريق بعد' }] }, fit: { level: 'medium', score: 99 } });
  const d = directorView({ today, profile: { facts }, funders: [unverified, funder(1)], activity: [{ at: '2026-12-10T08:00:00Z', type: 'task' }] });
  assert.equal(d.reality.apply, 1);
  assert.equal(d.reality.unverifiedApply, 1);
  const i1 = d.week.findIndex(w => w.text === 'قدّم إلى جهة 1'), i9 = d.week.findIndex(w => w.text === 'قدّم إلى جهة 9 (غير متحقق)');
  assert.ok(i1 >= 0 && i9 > i1);
});
