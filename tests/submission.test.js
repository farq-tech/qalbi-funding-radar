'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyChannel, buildSubmissionPackage } = require('../lib/submission');
const { computeReadiness } = require('../lib/readiness');

test('classifyChannel recognises email, login portals, web forms and unknown', () => {
  assert.equal(classifyChannel({ applicationUrl: 'mailto:grants@donor.org' }).channel, 'email');
  assert.equal(classifyChannel({ applicationUrl: 'mailto:grants@donor.org' }).target, 'grants@donor.org');
  assert.equal(classifyChannel({ applicationMethod: 'ترسل الطلبات عبر البريد grants@donor.org' }).channel, 'email');
  assert.equal(classifyChannel({ applicationUrl: 'https://services.asf.gov.sa/' }).channel, 'portal-login');
  assert.equal(classifyChannel({ applicationUrl: 'https://forms.donor.org/apply', applicationMethod: 'سجّل دخول المفوض عبر نفاذ' }).channel, 'portal-login');
  assert.equal(classifyChannel({ applicationUrl: 'https://forms.donor.org/apply' }).channel, 'web-form');
  assert.equal(classifyChannel({ applicationMethod: 'التقديم عبر بوابة الجهة' }).channel, 'portal-login');
  assert.equal(classifyChannel({}).channel, 'unknown');
});

const now = new Date('2026-12-06T09:00:00Z');
const documents = [{ id: 'd1', displayName: 'القوائم المالية 2025', category: 'مالية', status: 'جاهز', url: 'https://drive/f', expiresAt: '2027-01-01' }];

test('package lists missing items instead of filling them, and blocks unverified windows', () => {
  const need = { id: 'n1', name: 'عمليات القلب', projectSummary: 'تمويل عمليات', requiredAmount: 900000 };
  const opportunity = { title: 'منحة صحية', applicationUrl: 'mailto:grants@donor.org', requirements: 'قوائم مالية معتمدة؛ موازنة تفصيلية' };
  const readiness = computeReadiness({ opportunity, verification: { state: 'needs-verification' }, need, documents, now });
  const pkg = buildSubmissionPackage({ opportunity, readiness, need });
  assert.equal(pkg.readyToSubmit, false);
  assert.ok(pkg.blockers.some(item => item.includes('غير متحقق')));
  assert.ok(pkg.missingFields.includes('المبلغ المطلوب الموثق بمصدر وتاريخ'), 'undocumented amount is not used');
  assert.ok(!pkg.fields.some(field => field.key === 'requiredAmount'));
  assert.equal(pkg.attachments[0].displayName, 'القوائم المالية 2025');
  assert.equal(pkg.missingAttachments[0].status, 'غير مسجلة');
  assert.equal(pkg.emailDraft.to, 'grants@donor.org');
  assert.match(pkg.emailDraft.body, /يُستكمل قبل الإرسال/);
  assert.match(pkg.submittedBy, /لا يرسل/);
});

test('fully prepared opportunity is marked ready; portal steps keep login with the representative', () => {
  const need = { id: 'n1', name: 'عمليات القلب', projectSummary: 'س', targetBeneficiaries: 'س', expectedImpact: 'س', duration: '12 شهرًا', budgetBreakdown: 'س', serviceProvider: 'س', projectOwner: 'س', requiredAmount: 1000, costSource: 'عرض سعر', costSourceCheckedAt: '2026-12-01', unit: 'ريال سعودي' };
  const opportunity = { title: 'منحة', applicationUrl: 'https://services.asf.gov.sa/', requirements: 'قوائم مالية معتمدة' };
  const readiness = computeReadiness({ opportunity: { ...opportunity, owner: 'سارة', nextAction: 'إرسال' }, verification: { state: 'team-verified', deadline: '2026-12-20' }, need, documents, now });
  const pkg = buildSubmissionPackage({ opportunity, readiness, need });
  assert.equal(pkg.readyToSubmit, true);
  assert.equal(pkg.channel.channel, 'portal-login');
  assert.equal(pkg.emailDraft, null);
  assert.ok(pkg.steps[0].includes('لا تُحفظ بيانات دخوله'));
  assert.equal(pkg.fields.find(field => field.key === 'requiredAmount').value, '1,000 ريال سعودي');
});

test('funder budget restates a documented per-case cost in the funder format', () => {
  const { funderBudget } = require('../lib/submission');
  const funder = { 'الجهة': 'مؤسسة', unitCosts: [{ item: 'عملية جراحية', amount: 10000, unit: 'ريال للحالة' }] };
  const undocumented = funderBudget({ funder, need: { costPerCase: 45000 } });
  assert.equal(undocumented.lines.length, 0);
  const result = funderBudget({ funder, need: { costPerCase: 45000, caseCount: 4, costSource: 'عرض سعر المستشفى', costSourceCheckedAt: '2026-12-01' } });
  assert.match(result.lines.join('\n'), /الطلب من الجهة 40,000 ريال، والتكلفة الكلية 180,000 ريال، والفجوة 140,000 ريال/);
  assert.equal(funderBudget({ funder: { 'الجهة': 'x' }, need: null }), null);
});
