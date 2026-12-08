'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../lib/gifts');

const needs = [{ id: 'n1', name: 'قسطرة الأطفال' }, { id: 'n2', name: 'رواتب الممرضين' }];
const ok = (body, opts = {}) => { const r = g.normalizeGift(body, { needs, ...opts }); assert.ok(r.value, r.error); return r.value; };

test('amounts accept Arabic digits and separators, reject junk and zero', () => {
  assert.equal(g.parseAmount('١٢٬٥٠٠'), 12500);
  assert.equal(g.parseAmount('1,250.50'), 1250.5);
  assert.ok(Number.isNaN(g.parseAmount('12abc')));
  assert.match(g.normalizeGift({ amount: '0', receivedAt: '2026-12-01' }, { needs }).error, /أكبر من صفر/);
});

test('a received gift needs a real date; a pledge may have none', () => {
  assert.match(g.normalizeGift({ amount: 100 }, { needs }).error, /تاريخ/);
  assert.match(g.normalizeGift({ amount: 100, receivedAt: '2026-02-30' }, { needs }).error, /تاريخ/);
  assert.equal(ok({ amount: 100, status: 'متعهد به' }).status, 'متعهد به');
});

test('a purpose gift needs its purpose; a need gift needs an existing need', () => {
  assert.match(g.normalizeGift({ amount: 100, receivedAt: '2026-12-01', restriction: 'فئة' }, { needs }).error, /الفئة/);
  assert.match(g.normalizeGift({ amount: 100, receivedAt: '2026-12-01', restriction: 'احتياج', needId: 'nope' }, { needs }).error, /الاحتياج/);
  assert.equal(ok({ amount: 100, receivedAt: '2026-12-01', restriction: 'احتياج', needId: 'n1' }).needId, 'n1');
});

test('a need gift counts fully to its need and cannot be moved', () => {
  const gift = ok({ amount: 5000, receivedAt: '2026-12-01', restriction: 'احتياج', needId: 'n1' });
  assert.match(g.allocate(gift, { needId: 'n2', amount: 10 }, needs).error, /لا ينقل/);
  const s = g.summarize([gift], needs);
  assert.equal(s.byNeed.n1.received, 5000);
  assert.equal(s.byNeed.n2.received, 0);
});

test('a purpose gift moves only with the team confirming the need serves that purpose, and never beyond its balance', () => {
  let gift = ok({ amount: 1000, receivedAt: '2026-12-01', restriction: 'فئة', purpose: 'القسطرة' });
  assert.match(g.allocate(gift, { needId: 'n1', amount: 400 }, needs).error, /أكد/);
  gift = g.allocate(gift, { needId: 'n1', amount: 400, purposeConfirmed: true }, needs).gift;
  assert.match(g.allocate(gift, { needId: 'n1', amount: 600.01, purposeConfirmed: true }, needs).error, /600/);
  const s = g.summarize([gift], needs);
  assert.equal(s.byNeed.n1.received, 400);
  assert.deepEqual(s.purposes[0], { purpose: 'القسطرة', received: 1000, allocated: 400, left: 600, gifts: 1 });
  assert.equal(s.totals.restrictedLeft, 600);
});

test('pledges are reported apart and fund nothing, and cannot be allocated', () => {
  const pledge = ok({ amount: 900, status: 'متعهد به', restriction: 'احتياج', needId: 'n2' });
  const s = g.summarize([pledge], needs);
  assert.equal(s.totals.pledged, 900);
  assert.equal(s.totals.received, 0);
  assert.equal(s.byNeed.n2.received, 0);
  const general = ok({ amount: 900, status: 'متعهد به' });
  assert.match(g.allocate(general, { needId: 'n1', amount: 1 }, needs).error, /متعهد/);
});

test('editing cannot shrink a gift below what was allocated or change its restriction once used', () => {
  let gift = ok({ amount: 1000, receivedAt: '2026-12-01' });
  gift = g.allocate(gift, { needId: 'n2', amount: 700 }, needs).gift;
  assert.match(g.normalizeGift({ amount: 500 }, { needs, previous: gift }).error, /700/);
  assert.match(g.normalizeGift({ restriction: 'فئة', purpose: 'الأطفال' }, { needs, previous: gift }).error, /قيد/);
  const back = g.unallocate(gift, gift.allocations[0].id).gift;
  assert.equal(g.summarize([back], needs).totals.unrestrictedLeft, 1000);
});

test('cents do not drift: many small allocations sum exactly', () => {
  let gift = ok({ amount: 0.3, receivedAt: '2026-12-01' });
  gift = g.allocate(gift, { needId: 'n1', amount: 0.1 }, needs).gift;
  gift = g.allocate(gift, { needId: 'n1', amount: 0.2 }, needs).gift;
  assert.equal(g.summarize([gift], needs).totals.unrestrictedLeft, 0);
  assert.match(g.allocate(gift, { needId: 'n1', amount: 0.01 }, needs).error, /المتبقي/);
});

test('giftsForNeed finds direct and allocated gifts', () => {
  let a = ok({ amount: 50, receivedAt: '2026-12-01', restriction: 'احتياج', needId: 'n1' });
  let b = g.allocate(ok({ amount: 50, receivedAt: '2026-12-01' }), { needId: 'n1', amount: 10 }, needs).gift;
  assert.equal(g.giftsForNeed([a, b], 'n1').length, 2);
  assert.equal(g.giftsForNeed([a, b], 'n2').length, 0);
});

test('an edit never drops allocations: no switch to a need restriction, no return to pledge while allocated', () => {
  let gift = ok({ amount: 1000, receivedAt: '2026-12-01' });
  gift = g.allocate(gift, { needId: 'n2', amount: 300 }, needs).gift;
  assert.match(g.normalizeGift({ restriction: 'احتياج', needId: 'n1' }, { needs, previous: gift }).error, /قيد/);
  assert.match(g.normalizeGift({ status: 'متعهد به' }, { needs, previous: gift }).error, /متعهد/);
  assert.equal(ok({ notes: 'تعديل' }, { previous: gift }).allocations.length, 1);
});

test('a received gift cannot be dated in the future (Riyadh day); a pledge with a planned date can', () => {
  const now = new Date('2026-12-07T22:30:00Z'); // already 8 December in Riyadh
  assert.ok(g.normalizeGift({ amount: 10, receivedAt: '2026-12-08' }, { needs, now }).value);
  assert.match(g.normalizeGift({ amount: 10, receivedAt: '2026-12-09' }, { needs, now }).error, /المستقبل/);
  assert.ok(g.normalizeGift({ amount: 10, status: 'متعهد به', receivedAt: '2027-01-01' }, { needs, now }).value);
  assert.equal(g.parseAmount('۱۲۰۰'), 1200);
});
