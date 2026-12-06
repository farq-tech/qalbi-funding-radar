'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verificationState } = require('../lib/verification');
const { computeReadiness, matchRequirements } = require('../lib/readiness');

const now = new Date('2026-12-06T09:00:00Z');

test('automated detection alone never counts as verified', () => {
  const v = verificationState({ kind: 'auto', detectedWindowStatus: 'مفتوح', deadline: null, lastSeen: '2026-12-06T08:00:00Z', source: { lastSuccessAt: '2026-12-06T08:00:00Z' } }, now);
  assert.equal(v.state, 'needs-verification');
  assert.equal(v.confirmedWindowStatus, 'يحتاج تحقق');
  assert.equal(v.detectedWindowStatus, 'مفتوح');
  assert.equal(v.deadline, null);
  assert.ok(v.reasons.some(reason => reason.includes('لا يوجد موعد نهائي')));
});

test('recent named team verification confirms the window; expired one does not', () => {
  const base = { kind: 'auto', detectedWindowStatus: 'يحتاج تحقق', teamWindowStatus: 'مفتوح', teamVerifiedBy: 'سارة', deadline: '2026-12-20', lastSeen: '2026-12-06T08:00:00Z', source: { lastSuccessAt: '2026-12-06T08:00:00Z' } };
  assert.equal(verificationState({ ...base, teamVerifiedAt: '2026-12-04T09:00:00Z' }, now).state, 'team-verified');
  assert.equal(verificationState({ ...base, teamVerifiedAt: '2026-11-20T09:00:00Z' }, now).state, 'needs-verification');
  assert.equal(verificationState({ ...base, teamVerifiedBy: '', teamVerifiedAt: '2026-12-04T09:00:00Z' }, now).state, 'needs-verification');
});

test('a passed deadline closes the window even if the team marked it open', () => {
  const v = verificationState({ kind: 'manual', teamWindowStatus: 'مفتوح', teamVerifiedBy: 'س', teamVerifiedAt: '2026-12-05T09:00:00Z', deadline: '2026-12-01' }, now);
  assert.equal(v.state, 'closed-by-deadline');
  assert.equal(v.confirmedWindowStatus, 'مغلق');
});

test('failed or stale source checks are surfaced, not hidden', () => {
  const failing = verificationState({ kind: 'auto', teamWindowStatus: 'مفتوح', teamVerifiedBy: 'س', teamVerifiedAt: '2026-12-05T09:00:00Z', lastSeen: '2026-12-01T00:00:00Z', source: { lastSuccessAt: '2026-12-01T00:00:00Z', lastError: 'HTTP 503' } }, now);
  assert.equal(failing.stale, true);
  assert.equal(failing.state, 'needs-verification');
  assert.ok(failing.reasons.some(reason => reason.includes('HTTP 503')));
  const vanished = verificationState({ kind: 'auto', lastSeen: '2026-12-01T00:00:00Z', source: { lastSuccessAt: '2026-12-06T08:00:00Z' } }, now);
  assert.ok(vanished.reasons.some(reason => reason.includes('لم تظهر الفرصة')));
});

test('requirements are matched to registered documents with expiry awareness', () => {
  const documents = [
    { id: 'd1', category: 'مالية', displayName: 'القوائم المالية المعتمدة 2025', status: 'جاهز', url: 'https://drive/x', expiresAt: '2027-06-01' },
    { id: 'd2', category: 'حوكمة', displayName: 'محضر مجلس الإدارة', status: 'جاهز', url: 'https://drive/y', expiresAt: '2026-11-01' },
    { id: 'd3', category: 'تراخيص', displayName: 'شهادة تسجيل الجمعية', status: 'جاهز', url: 'https://drive/z', expiresAt: '2026-12-20' },
  ];
  const rows = matchRequirements('قوائم مالية معتمدة للسنة السابقة؛ محضر مجلس الإدارة؛ موازنة تفصيلية؛ شهادة تسجيل سارية؛ أي شيء آخر غير مصنف', documents, now);
  const byGroup = Object.fromEntries(rows.map(row => [row.groups[0] || row.requirement, row.status]));
  assert.equal(byGroup['القوائم المالية المعتمدة'], 'متوفرة');
  assert.equal(byGroup['محضر مجلس الإدارة'], 'منتهية الصلاحية');
  assert.equal(byGroup['الموازنة التفصيلية'], 'غير مسجلة');
  assert.equal(byGroup['الترخيص أو شهادة التسجيل'], 'متوفرة وتنتهي قريبًا');
  assert.equal(rows.at(-1).status, 'يحتاج مراجعة يدوية');
});

test('readiness never invents amounts and flags historical budgets', () => {
  const need = { id: 'n1', name: 'عمليات القلب', requiredAmount: 500000, historicalBudgetYear: '2023', historicalBudgetReference: 'ميزانية 2023' };
  const r = computeReadiness({ opportunity: { title: 'منحة', requirements: '', amount: '', stage: 'يحتاج تحقق' }, verification: { state: 'needs-verification' }, need, documents: [], now });
  assert.equal(r.amount.value, null);
  assert.equal(r.need.requiredAmount, null, 'amount without cost source and date is not treated as current');
  assert.ok(r.need.warnings.some(item => item.includes('تاريخية')));
  assert.ok(r.nextSteps.some(item => item.includes('يدويًا بواسطة ممثل الجمعية')));
  assert.ok(r.nextSteps.some(item => item.includes('المتطلبات غير مسجلة')));
  const documented = computeReadiness({ opportunity: { title: 'x' }, verification: null, need: { ...need, costSource: 'عرض سعر المستشفى', costSourceCheckedAt: '2026-11-30', availableAmount: 100000, availableAmountSource: 'الإدارة المالية', availableAmountCheckedAt: '2026-11-30' }, now });
  assert.equal(documented.need.requiredAmount, 500000);
  assert.equal(documented.need.gap, 400000);
});
