'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const caseFunding = require('../lib/case-funding');

test('review item 39: the case cap warns when Qalbi figures are more than 6 hours old', () => {
  const need = { id: 'n1', name: 'حالة (بيانات وهمية)', qalbi: { code: 'Q-TEST', remaining: 10000, syncedAt: '2026-01-01T00:00:00Z' } };
  // 5 hours old is still fresh enough.
  const db = { needs: [need], manualOpportunities: [{ id: 'm1', title: 'فرصة (وهمية)', status: 'قيد التجهيز', needId: 'n1', requestedAmount: '5000' }], qalbiLink: { lastPullOkAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString() } };
  assert.equal(caseFunding.caseSummary(db, 'n1').stale, false);
  const old = { ...db, qalbiLink: { lastPullOkAt: new Date(Date.now() - 7 * 3600 * 1000).toISOString() } };
  assert.equal(caseFunding.caseSummary(old, 'n1').stale, true);
  assert.equal(caseFunding.caseSummary({ ...db, qalbiLink: {} }, 'n1').stale, true);
  // A team need (not from Qalbi) is never flagged.
  assert.equal(caseFunding.caseSummary({ needs: [{ id: 'n2', requiredAmount: 5000 }] }, 'n2').stale, false);
  // Over the cap with stale figures: the refusal says the figures may be out of date.
  const next = { status: 'قيد التجهيز', needId: 'n1', requestedAmount: '20000' };
  const reason = caseFunding.guard(old, 'manual-m1', next);
  assert.match(reason, /يتجاوز المتبقي/);
  assert.match(reason, /لم تتحدث منذ أكثر من 6 ساعات/);
  assert.doesNotMatch(caseFunding.guard(db, 'manual-m1', next), /ساعات/);
});
