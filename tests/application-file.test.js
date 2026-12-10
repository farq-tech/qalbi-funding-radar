'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { applicationFile, budget } = require('../lib/application-file');
const { opportunityVerdict } = require('../lib/eligibility');

const now = new Date('2026-12-10T09:00:00Z'), today = '2026-12-10';
const c = { id: 'n1', qalbi: { code: 'Q-7', categoryLabel: 'عمليات القلب للأطفال', goal: 60000, raised: 20000, remaining: 40000 } };

test('budget: funder reference below the remaining asks the reference and names the gap', () => {
  const b = budget({ q: c.qalbi, unitCosts: [{ item: 'عملية جراحية', amount: 10000, unit: 'ريال للحالة' }], today });
  assert.equal(b.requested, 10000);
  assert.equal(b.gap, 30000);
  assert.equal(b.rows.find(r => r.label === 'المتبقي على الحالة').amount, b.requested + b.gap);
});

test('budget: no reference asks the remaining, never more', () => {
  const b = budget({ q: c.qalbi, unitCosts: [], today });
  assert.equal(b.requested, 40000);
  assert.equal(b.gap, 0);
});

test('budget: no remaining from Qalbi asks nothing', () => {
  assert.equal(budget({ q: { code: 'X' }, unitCosts: [], today }).requested, null);
});

test('file: letter without patient identity, todo lists what is missing, draft answers flagged', () => {
  const donor = { id: 5, 'الجهة': 'جهة اختبار', 'أبرز المتطلبات': 'تصريح جمع التبرعات', unitCosts: [] };
  const profile = { answers: [{ key: 'about', label: 'نبذة', text: 'نص', status: 'مسودة' }], facts: {} };
  const verdict = opportunityVerdict({ opportunity: { requirements: donor['أبرز المتطلبات'] }, profile, documents: [], now });
  const f = applicationFile({ c, donor, study: { channel: 'portal', applicationUrl: 'https://example.org/apply', requiredDocuments: ['القوائم المالية المدققة'] }, profile, documents: [], verdict, today, now });
  assert.equal(f.ready, false);
  assert.ok(f.todo.some(t => t.text.includes('اعتمد الإجابات')));
  assert.ok(f.todo.some(t => t.text.startsWith('استكمل')));
  assert.equal(f.channel.label, 'بوابة الجهة');
  assert.match(f.letter, /Q-7/);
  assert.equal(f.attachments.length, 2);
  assert.ok(f.attachments.every(a => a.status !== 'جاهز'));
});
