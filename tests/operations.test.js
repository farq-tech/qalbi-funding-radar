'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ops = require('../lib/operations');

test('missed: only a recorded deadline that passed without a sent request; days available counted from first seen', () => {
  const db = { opportunityApplications: { b: { status: 'تم التقديم' }, c: { status: 'قيد التجهيز' } }, manualOpportunities: [], applications: {} };
  const monitored = [
    { id: 'a', title: 'فاتت بلا طلب', sourceName: 'س', deadline: '2026-12-01', firstSeen: '2026-11-21T08:00:00Z' },
    { id: 'b', title: 'قُدّم عليها', deadline: '2026-12-01', firstSeen: '2026-11-01' },
    { id: 'c', title: 'فاتت أثناء التجهيز', deadline: '2026-12-05' },
    { id: 'd', title: 'لم تنته', deadline: '2026-12-20' },
    { id: 'e', title: 'بلا موعد' },
  ];
  const donors = [{ id: 1, 'الجهة': 'جهة موعدها فات', 'الموعد النهائي': '2026-10-01' }, { id: 2, 'الجهة': 'جهة بلا موعد', 'الموعد النهائي': 'غير معلن' }];
  const { items, undated } = ops.missedOpportunities({ db, donors, monitored, today: '2026-12-13' });
  assert.deepEqual(items.map(i => [i.title, i.status]), [['فاتت أثناء التجهيز', 'قيد التجهيز'], ['فاتت بلا طلب', 'لم يُفتح طلب'], ['جهة موعدها فات', 'لم يُفتح طلب']]);
  assert.equal(items.find(i => i.title === 'فاتت بلا طلب').daysAvailable, 10);
  assert.equal(items.find(i => i.title === 'فاتت بلا طلب').daysAgo, 12);
  assert.equal(items.find(i => i.title === 'فاتت أثناء التجهيز').daysAvailable, null, 'no first-seen date, no guess');
  assert.deepEqual(undated, { auto: 1, manual: 0 });
});

test('timeline: oldest first, stage and money changes with who recorded them; untracked fields left out', () => {
  const record = { history: [
    { at: '2026-12-10T09:00:00Z', by: 'ب', changes: { status: { from: 'تم التقديم', to: 'مقبول' }, approvedAmount: { from: '', to: 5000 } } },
    { at: '2026-12-01T09:00:00Z', changes: { owner: { from: '', to: 'س' } } },
    { at: '2026-11-20T09:00:00Z', by: 'أ', changes: { status: { from: '', to: 'قيد التجهيز' } } },
  ] };
  const t = ops.timeline(record);
  assert.deepEqual(t.map(x => [x.by, x.parts.map(p => `${p.field}:${p.to}`).join('|')]), [['أ', 'المرحلة:قيد التجهيز'], ['ب', 'المرحلة:مقبول|المعتمد:5000']]);
});
