'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { emptyWorkspace } = require('../lib/workspace');
const funders = require('../lib/funders');
const profile = require('../lib/profile');

const seed = db => funders.applyFunderSeed(db, { newId: () => crypto.randomUUID(), now: '2026-12-07T00:00:00Z' });

test('funder seed adds reviewed funders, tasks and outreach once', () => {
  const db = emptyWorkspace();
  const first = seed(db);
  assert.equal(first.applied, true);
  assert.equal(first.added.funders, funders.FUNDERS.length);
  assert.equal(db.customDonors.length, funders.FUNDERS.length);
  assert.ok(db.tasks.some(task => task.relatedType === 'جهة دعم' && task.title.includes('سليمان الراجحي')));
  assert.equal(db.partners.length, funders.SEED_PARTNERS.length);
  const again = seed(db);
  assert.equal(again.applied, false);
  assert.equal(db.customDonors.length, funders.FUNDERS.length);
});

test('funder seed keeps an existing record with the same website', () => {
  const db = emptyWorkspace();
  db.customDonors.push({ id: 40, 'الجهة': 'سليمان الراجحي', 'رابط الموقع الرسمي': 'https://www.rf.org.sa' });
  seed(db);
  assert.equal(db.customDonors.filter(item => /rf\.org\.sa/.test(item['رابط الموقع الرسمي'])).length, 1);
  const task = db.tasks.find(item => item.title.includes('سليمان الراجحي'));
  assert.equal(task.relatedId, '40');
});

test('seeded funders carry no invented deadline and keep the past pattern apart', () => {
  for (const funder of funders.FUNDERS) {
    assert.ok(!/^20\d\d-\d\d-\d\d$/.test(funder['الموعد النهائي']), funder['الجهة']);
    assert.ok(funder['النمط السابق']);
  }
});

test('eligibility uses recorded facts and leaves unknowns as not recorded', () => {
  const p = profile.withProfileDefaults({ facts: { governanceScore: 72, vatRegistered: 'نعم' } });
  const checks = funders.evaluateEligibility(['licence', 'governance-80', 'vat', 'audited', 'donation-permit', 'partner-registration'], p, { permitStatus: 'منتهٍ بحسب تاريخ الانتهاء', registrationStatus: 'قيد القبول' });
  const by = Object.fromEntries(checks.map(item => [item.code, item.status]));
  assert.deepEqual(by, { licence: 'جاهز', 'governance-80': 'ينقص', vat: 'جاهز', audited: 'غير مسجل', 'donation-permit': 'ينقص', 'partner-registration': 'ينقص' });
});

test('profile inputs validate dates, scores and documented impact', () => {
  assert.ok(profile.factsInput({ governanceScore: '120' }).error);
  assert.ok(profile.factsInput({ ncnpUpdatedAt: '2026-13-01' }).error);
  assert.equal(profile.factsInput({ governanceScore: '85' }).facts.governanceScore, 85);
  assert.ok(profile.impactInput({ label: 'عمليات قسطرة', value: '50' }).error);
  assert.equal(profile.impactInput({ label: 'عمليات قسطرة', value: '50', source: 'سجل الجمعية', checkedAt: '2026-12-07' }).item.value, 50);
  const answer = profile.answerInput({ text: 'نص', approvedBy: 'المدير التنفيذي' }, { key: 'about' });
  assert.equal(answer.status, 'معتمد');
});

test('eligibility does not pass on stale audited statements or an old NCNP update', () => {
  const profile = { facts: { auditedYear: '2019', ncnpUpdatedAt: '2024-01-10' } };
  const checks = funders.evaluateEligibility(['audited', 'ncnp-updated'], profile, { today: '2026-12-07' });
  assert.deepEqual(checks.map(item => item.status), ['ينقص', 'ينقص']);
  const fresh = funders.evaluateEligibility(['audited', 'ncnp-updated'], { facts: { auditedYear: '2025', ncnpUpdatedAt: '2026-06-01' } }, { today: '2026-12-07' });
  assert.deepEqual(fresh.map(item => item.status), ['جاهز', 'جاهز']);
});

test('announced funders are added once, and portals fill only what the team left empty', () => {
  const db = emptyWorkspace();
  db.customDonors.push({ id: 75, 'الجهة': 'مؤسسة الملوان والوقفية', 'رابط التقديم': '' }, { id: 292, 'الجهة': 'مؤسسة علي بن حسين بن حمران الأهلية' }, { id: 300, 'الجهة': 'ديم', 'رابط الموقع الرسمي': 'https://deem-ngos.org' });
  db.donorUpdates = { 292: { 'رابط التقديم': 'https://team.example/' } };
  const first = funders.applyAnnouncedFunders(db);
  assert.deepEqual(first.added, { funders: 8, portals: 1 });
  assert.equal(db.donorUpdates['75']['رابط التقديم'], 'https://gate.almalwan.org/register');
  assert.equal(db.donorUpdates['292']['رابط التقديم'], 'https://team.example/');
  assert.equal(new Set(db.customDonors.map(d => d.id)).size, db.customDonors.length);
  assert.equal(funders.applyAnnouncedFunders(db).applied, false);
});
