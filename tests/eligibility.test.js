'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { opportunityVerdict } = require('../lib/eligibility');

const now = new Date('2026-12-10T09:00:00Z');
const facts = { licenceStatus: 'ساري', auditedYear: '2025', bankAccount: 'نعم' };
const full = { facts };
const docs = [
  { category: 'الترخيص', displayName: 'شهادة التسجيل', status: 'جاهز', url: 'https://example.org/l.pdf', expiresAt: '2027-06-01' },
  { category: 'القوائم المالية', displayName: 'القوائم المالية المدققة 2025', status: 'جاهز', url: 'https://example.org/f.pdf' },
  { category: 'الحساب البنكي', displayName: 'خطاب الحساب البنكي', status: 'جاهز', url: 'https://example.org/b.pdf' },
];

test('nothing recorded: the three core items are missing, each with where to fix it', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: {}, documents: [], now });
  assert.equal(v.level, 'missing');
  assert.match(v.label, /^ينقصنا: /);
  assert.ok(v.missing.some(m => m.label === 'القوائم المالية المدققة لسنة 2025'));
  assert.ok(v.missing.every(m => m.href));
});

test('all recorded and the window open: ready now', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: full, documents: docs, now });
  assert.equal(v.level, 'ready', JSON.stringify(v.missing));
  assert.equal(v.label, 'جاهزون للتقديم الآن');
});

test('ready but the window is closed or unconfirmed: says so, never «now»', () => {
  assert.equal(opportunityVerdict({ opportunity: { windowStatus: 'مغلق' }, profile: full, documents: docs, now }).level, 'ready-closed');
  assert.equal(opportunityVerdict({ opportunity: {}, profile: full, documents: docs, now }).level, 'ready-check');
});

test('old audited year is missing with the expected year', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: { facts: { ...facts, auditedYear: '2023' } }, now });
  assert.equal(v.level, 'missing');
  assert.ok(v.missing.some(m => m.label.includes('2025')));
});

test('requirements text adds the conditions it names', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح', requirements: 'تصريح جمع التبرعات ساري' }, profile: full, context: { permitStatus: 'غير معروف' }, now });
  assert.equal(v.level, 'missing');
  assert.ok(v.missing.some(m => m.code === 'donation-permit'));
});

test('challenger: a recorded fact without its file is not «ready»', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: full, documents: [], now });
  assert.equal(v.level, 'missing');
  assert.ok(v.missing.some(m => m.label === 'ملف القوائم المالية المدققة' && m.href === '/requirements.html'));
});

test('challenger: an expired licence file is not «ready»', () => {
  const expired = docs.map(d => d.category === 'الترخيص' ? { ...d, expiresAt: '2026-01-01' } : d);
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: full, documents: expired, now });
  assert.ok(v.missing.some(m => m.label === 'ملف الترخيص أو شهادة التسجيل' && m.why.includes('منتهٍ')));
});

test('challenger: a passed deadline is never «ready now», whatever the window says', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح', deadline: '2026-12-01' }, profile: full, documents: docs, now });
  assert.equal(v.level, 'ready-closed');
  assert.match(v.label, /انقضى/);
});

test('challenger: clauses the system could not match keep it from «ready now»', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح', requirements: 'أن يكون للجمعية فرع في المنطقة الشرقية' }, profile: full, documents: docs, now });
  assert.equal(v.level, 'ready-check');
  assert.match(v.label, /يراجعها الفريق/);
});
