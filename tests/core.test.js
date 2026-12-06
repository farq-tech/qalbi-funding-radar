'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../lib/core');

test('canonicalUrl ignores scheme, www, tracking params, trailing slash, hash and param order', () => {
  const a = core.canonicalUrl('https://www.Example.org/grants/2026/?utm_source=x&b=2&a=1#apply');
  const b = core.canonicalUrl('http://example.org/grants/2026?a=1&b=2');
  assert.equal(a, b);
  assert.equal(a, 'example.org/grants/2026?a=1&b=2');
  assert.notEqual(core.canonicalUrl('https://example.org/grants/1'), core.canonicalUrl('https://example.org/grants/2'));
  assert.equal(core.canonicalUrl('javascript:alert(1)'), '');
  assert.equal(core.canonicalUrl('not a url'), '');
  assert.equal(core.canonicalUrl('mailto:Grants@Example.org?subject=x'), 'mailto:grants@example.org');
  assert.equal(core.canonicalUrl('https://example.org/index.html'), 'example.org');
});

test('normalizeName unifies Arabic letter variants, diacritics and punctuation', () => {
  assert.equal(core.normalizeName('مُؤسَّسة  الإحسان، الخيرية'), core.normalizeName('مؤسسه الاحسان الخيريه'));
  assert.equal(core.normalizeName('صندوق ـــ دعم'), 'صندوق دعم');
  assert.equal(core.normalizeName('منحة ١٢'), core.normalizeName('منحة 12'));
});

test('validDate rejects impossible dates and accepts empty', () => {
  assert.equal(core.validDate(''), true);
  assert.equal(core.validDate('2026-02-28'), true);
  assert.equal(core.validDate('2026-02-30'), false);
  assert.equal(core.validDate('2026-13-01'), false);
  assert.equal(core.validDate('26-01-01'), false);
});

test('isPastDeadline uses the Riyadh calendar day and never invents a deadline', () => {
  // 2026-12-06 22:30 UTC is already 2026-12-07 in Riyadh.
  const now = new Date('2026-12-06T22:30:00Z');
  assert.equal(core.riyadhDate(now), '2026-12-07');
  assert.equal(core.isPastDeadline('2026-12-06', now), true);
  assert.equal(core.isPastDeadline('2026-12-07', now), false);
  assert.equal(core.isPastDeadline(null, now), false);
  assert.equal(core.isPastDeadline('غير معلن', now), false);
  assert.equal(core.daysUntil('2026-12-14', now), 7);
});

test('isRecentVerification honours the window and rejects future timestamps', () => {
  const now = Date.parse('2026-12-06T09:00:00Z');
  assert.equal(core.isRecentVerification('2026-12-01T09:00:00Z', 7, now), true);
  assert.equal(core.isRecentVerification('2026-11-20T09:00:00Z', 7, now), false);
  assert.equal(core.isRecentVerification('2026-12-09T09:00:00Z', 7, now), false);
  assert.equal(core.isRecentVerification('', 7, now), false);
});

test('pickFields keeps stored values for keys missing from a partial update', () => {
  const old = { title: 'قديم', notes: 'ملاحظة مهمة', owner: 'سارة' };
  const out = core.pickFields({ title: ' جديد ', owner: '' }, { title: 10, notes: 100, owner: 50 }, old);
  assert.deepEqual(out, { title: 'جديد', notes: 'ملاحظة مهمة', owner: '' });
  assert.deepEqual(core.pickFields({ title: 'x' }, { title: 10, notes: 5 }), { title: 'x', notes: '' });
});
