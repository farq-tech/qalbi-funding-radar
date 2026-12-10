'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { boardReport } = require('../lib/focus');

const apps = [
  { funder: 'أ', stage: 'sent', status: 'تم التقديم', requested: 50000, date: '2026-12-01' },
  { funder: 'ب', stage: 'review', status: 'قيد المراجعة', requested: 0, date: '2026-11-20' },
  { funder: 'ج', stage: 'accepted', status: 'مقبول', requested: 30000, approved: 30000, received: 25000, date: '2026-10-01' },
  { funder: 'د', stage: 'preparing', status: 'قيد التجهيز', requested: 10000 },
];

test('cover: received equals the pipeline total; in-pipeline is only what waits for a reply', () => {
  const r = boardReport({ apps, month: '2026-12', today: '2026-12-10', openOpportunities: { total: 5, funders: 3, monitored: 1, manual: 1 } });
  assert.equal(r.cover.received.amount, r.totals.received);
  assert.equal(r.cover.received.amount, 25000);
  assert.equal(r.cover.pipeline.amount, 50000);
  assert.equal(r.cover.pipeline.count, 2);
  assert.equal(r.cover.pipeline.unpriced, 1);
  assert.equal(r.cover.pipeline.preparing, 1);
  assert.equal(r.cover.opportunities.total, r.cover.opportunities.funders + r.cover.opportunities.monitored + r.cover.opportunities.manual);
});
