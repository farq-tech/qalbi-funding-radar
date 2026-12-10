'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { opportunityVerdict } = require('../lib/eligibility');

const now = new Date('2026-12-10T09:00:00Z');
const facts = { licenceStatus: 'ساري', auditedYear: '2025', bankAccount: 'نعم' };
const full = { facts };

test('nothing recorded: the three core items are missing, each with where to fix it', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: {}, documents: [], now });
  assert.equal(v.level, 'missing');
  assert.match(v.label, /^ينقصنا: /);
  assert.ok(v.missing.some(m => m.label === 'القوائم المالية المدققة لسنة 2025'));
  assert.ok(v.missing.every(m => m.href));
});

test('all recorded and the window open: ready now', () => {
  const v = opportunityVerdict({ opportunity: { windowStatus: 'مفتوح' }, profile: full, documents: [], now });
  assert.equal(v.level, 'ready', JSON.stringify(v.missing));
  assert.equal(v.label, 'جاهزون للتقديم الآن');
});

test('ready but the window is closed or unconfirmed: says so, never «now»', () => {
  assert.equal(opportunityVerdict({ opportunity: { windowStatus: 'مغلق' }, profile: full, now }).level, 'ready-closed');
  assert.equal(opportunityVerdict({ opportunity: {}, profile: full, now }).level, 'ready-check');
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
