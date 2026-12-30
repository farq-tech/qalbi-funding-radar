'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('../lib/funder-check');
const { fitOf } = require('../lib/focus');

const study = (over = {}) => ({ siteStatus: 'ok', checkStatus: 'ok', officialSite: 'https://f.example.org/', health: 'yes', treatment: 'yes', supportsCharities: 'yes', riyadhOk: 'yes', applicationStatus: 'open', channel: 'portal', applicationUrl: 'https://f.example.org/apply', checkedAt: '2026-12-13', ...over });
const rec = (fields = {}) => ({ key: 'k', serial: '1', fields: { 'م': '1', 'اسم الجهة': 'مؤسسة', ...fields } });

test('the three conditions: funds treatment or health, accepts a Riyadh charity, open or seasonal through a known channel', () => {
  assert.equal(fc.conditions(study()).met, true);
  assert.equal(fc.conditions(study({ applicationStatus: 'seasonal' })).met, true);
  assert.deepEqual(fc.conditions(study({ health: 'unclear', treatment: 'unclear' })).unmet, ['تمويل العلاج أو الصحة غير واضح']);
  assert.deepEqual(fc.conditions(study({ riyadhOk: 'no' })).unmet, ['دعمها مقيّد بمنطقة أخرى']);
  assert.deepEqual(fc.conditions(study({ applicationStatus: 'not-stated' })).unmet, ['حالة التقديم غير معلنة']);
  assert.deepEqual(fc.conditions(study({ channel: 'غير معلن', applicationUrl: null })).unmet, ['قناة التقديم غير معروفة']);
  assert.equal(fc.conditions(null).unmet.length, 3);
});

test('an older study without the new fields: open_now decides the status, and Riyadh stays unclear', () => {
  const old = { health: 'yes', treatment: 'yes', openNow: 'unclear', channel: 'portal' };
  assert.equal(fc.applicationStatus(old), 'not-stated');
  assert.equal(fc.applicationStatus({ ...old, openNow: 'yes' }), 'open');
  assert.equal(fc.conditions(old).riyadh, 'unclear');
});

test('high fit is withheld unless all three conditions hold, even when the team chose high', () => {
  const strong = { 'ملاءمة قلبي': 'عالية', 'الأولوية': 'أ' };
  const standing = { key: 'apply' };
  const open = fitOf({ study: study(), standing, donor: strong, gate: { ...fc.conditions(study()), conflicts: [] } });
  assert.equal(open.level, 'high');
  const g = fc.conditions(study({ applicationStatus: 'not-stated' }));
  const capped = fitOf({ study: study({ applicationStatus: 'not-stated' }), standing, donor: strong, gate: { ...g, conflicts: [] } });
  assert.equal(capped.level, 'medium'); assert.equal(capped.cappedFrom, 'high'); assert.ok(capped.cautions.includes('حالة التقديم غير معلنة'));
  const team = fitOf({ study: null, standing: null, review: { level: 'high', by: 'سارة' }, gate: { ...fc.conditions(null), conflicts: [] } });
  assert.equal(team.level, 'medium'); assert.match(team.label, /قرار الفريق/);
});

test('a directory that names other fields while the site claims health is a conflict, and the funder cannot be high', () => {
  const records = [rec({ 'مجالات الدعم': 'المجال الشرعي والتعليمي والدعوي والقرآن الكريم' })];
  const found = fc.conflicts(records, study());
  assert.equal(found.length, 1); assert.match(found[0], /الشرعي/);
  const fit = fitOf({ study: study(), standing: { key: 'apply' }, donor: { 'ملاءمة قلبي': 'عالية', 'الأولوية': 'أ' }, gate: { ...fc.conditions(study()), conflicts: found } });
  assert.equal(fit.level, 'medium'); assert.equal(fit.conflict, true);
  // a health field in the directory agrees with the site; a failed check raises nothing
  assert.deepEqual(fc.conflicts([rec({ 'مجالات الدعم': 'صحي واجتماعي' })], study()), []);
  assert.deepEqual(fc.conflicts(records, study({ checkStatus: 'failed' })), []);
  // a region limit in the directory against a site that says Riyadh/kingdom
  assert.equal(fc.conflicts([rec({ 'مجالات الدعم': 'صحي', 'قيد النطاق الجغرافي': 'عنيزة فقط' })], study()).length, 1);
  // the checker's own note is kept
  assert.deepEqual(fc.conflicts([rec()], study({ directoryConflict: 'الدليل يذكر مدينة أخرى' })), ['الدليل يذكر مدينة أخرى']);
});

test('the automatic check counts as working only after a non-manual source succeeded in the last 72 hours', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  assert.equal(fc.monitorHealth({ sources: [] }, now).working, false);
  assert.equal(fc.monitorHealth({ sources: [{ lastSuccessAt: null }, { manualOnly: true, lastSuccessAt: '2026-12-13T10:00:00Z' }] }, now).working, false);
  assert.equal(fc.monitorHealth({ sources: [{ lastSuccessAt: '2026-12-09T10:00:00Z' }] }, now).working, false);
  const ok = fc.monitorHealth({ sources: [{ lastSuccessAt: '2026-12-13T10:00:00Z' }, { lastSuccessAt: null }] }, now);
  assert.equal(ok.working, true); assert.equal(ok.succeeded, 1); assert.equal(ok.total, 2);
});

test('report rows count checked, failed and never-checked funders; the CSV has a header and one line per funder', () => {
  const rows = [
    fc.reportRow({ id: 1, name: 'أ', records: [rec()], study: study() }),
    fc.reportRow({ id: 2, name: 'ب', records: [rec()], study: study({ checkStatus: 'failed', siteStatus: 'not-official', checkFailureReason: 'لم يوجد موقع رسمي' }) }),
    fc.reportRow({ id: 3, name: 'ج', records: [rec()], study: null }),
  ];
  const s = fc.reportSummary(rows);
  assert.deepEqual([s.total, s.checkedOk, s.failed, s.notChecked, s.highReady], [3, 1, 1, 1, 1]);
  assert.equal(rows[1].failure, 'لم يوجد موقع رسمي');
  const csv = fc.reportCsv(rows).trim().split('\r\n');
  assert.equal(csv.length, 4); assert.match(csv[0], /رابط الحكم/); assert.match(csv[2], /فشل/);
});

test('the letter states what a funder funds only when it is sourced, dated and not in dispute', () => {
  const focus = require('../lib/focus');
  const base = { fundsWhat: 'علاج المرضى المحتاجين', checkedAt: '2026-12-13', basisUrl: 'https://example.org/grants', checkStatus: 'ok', siteStatus: 'ok' };
  assert.equal(focus.sourcedFundsWhat(base), 'علاج المرضى المحتاجين');
  assert.equal(focus.sourcedFundsWhat({ ...base, checkStatus: 'failed' }), '', 'failed check');
  assert.equal(focus.sourcedFundsWhat({ ...base, siteStatus: 'not-official' }), '', 'not the funder site');
  assert.equal(focus.sourcedFundsWhat({ ...base, checkedAt: '' }), '', 'no date');
  assert.equal(focus.sourcedFundsWhat({ ...base, basisUrl: '', sources: [], officialSite: null }), '', 'no source');
  assert.equal(focus.sourcedFundsWhat({ ...base, fundsWhat: 'غير معلن' }), '', 'unstated');
  assert.equal(focus.sourcedFundsWhat(base, ['تعارض']), '', 'in conflict with the directory');
  const c = { id: 'n1', qalbi: { code: 'Q-1', categoryLabel: 'قسطرة قلبية', remaining: 1000 } };
  const letter = focus.caseLetter({ c, funder: { name: 'جهة', study: { ...base, checkStatus: 'failed' } }, today: '2026-12-13' });
  assert.ok(!letter.includes('تعلن في موقعها الرسمي'));
});

test('geographic scope: the official site wins, directory notes restrict only with a place and a limiting word', () => {
  const { geoScope, conditions } = require('../lib/funder-check');
  const rec = note => [{ fields: { 'قيد النطاق الجغرافي': note } }];
  assert.equal(geoScope(rec('متخصصة في عسير فقط')).excludesRiyadh, true);
  assert.equal(geoScope(rec('الدعم داخل المنطقة الشرقية فقط')).excludesRiyadh, true);
  assert.equal(geoScope(rec('منطقة مكة المكرمة')).excludesRiyadh, true);
  assert.equal(geoScope(rec('الاسم يشير إلى المنطقة الشرقية')).label, 'مقيّد حسب اسم الجهة (يحتاج تحقق)');
  assert.equal(geoScope(rec('جهة وطنية')).kind, 'national');
  assert.equal(geoScope(rec('تخدم جميع المناطق؛ لها مكتب آخر في الدمام (حي الريان)')).excludesRiyadh, false);
  assert.equal(geoScope(rec('تُستلم المشاريع عن طريق الإيميل فقط')).kind, 'not-stated', 'not about geography');
  assert.equal(geoScope(rec('المدينة من العنوان')).kind, 'not-stated');
  assert.equal(geoScope(rec('الأولوية لأهل المنطقة')).excludesRiyadh, false, 'a preference is not a restriction');
  const ok = { checkStatus: 'ok', siteStatus: 'ok', riyadhOk: 'yes', checkedAt: '2026-12-13', basisUrl: 'https://x.org' };
  assert.equal(geoScope(rec('متخصصة في عسير فقط'), ok).excludesRiyadh, false, 'the official site wins');
  assert.equal(geoScope([], { ...ok, riyadhOk: 'no' }).excludesRiyadh, true);
  const restricted = geoScope(rec('الدعم داخل عنيزة فقط'));
  const full = { checkStatus: 'ok', siteStatus: 'ok', health: 'yes', treatment: 'yes', riyadhOk: 'unclear', applicationStatus: 'open', channel: 'portal', applicationUrl: 'https://x.org/apply' };
  assert.equal(conditions(full, { scope: restricted }).riyadh, 'no');
});

test('a funder restricted to another region never appears in a case\'s recommendations', () => {
  const focus = require('../lib/focus');
  const base = { study: { treatment: 'yes', health: 'yes', supportsCharities: 'yes', checkStatus: 'ok' }, standing: { key: 'apply' }, fit: { level: 'medium', score: 50 } };
  const funders = [{ id: 1, name: 'وطنية', ...base, scope: { excludesRiyadh: false } }, { id: 2, name: 'مقيدة', ...base, scope: { excludesRiyadh: true } }];
  const cases = [{ id: 'n1', qalbi: { code: 'Q-1', categoryLabel: 'قسطرة', remaining: 5000 } }];
  const names = focus.caseMatches({ cases, funders }).flatMap(m => (m.funders || []).map(f => f.name));
  assert.ok(!names.includes('مقيدة'));
});

test('funder verification: unverified until a named team member approves; reasons say why; never «ملاءمة عالية»', () => {
  const study = { checkedAt: '2026-12-13', checkStatus: 'ok', siteStatus: 'ok' };
  const none = fc.funderVerification({ study });
  assert.equal(none.verified, false);
  assert.deepEqual(none.reasons.map(r => r.key), ['not-reviewed']);
  const failed = fc.funderVerification({ study: { ...study, checkStatus: 'failed', checkFailureReason: 'الموقع لا يستجيب' }, conflicts: ['الدليل يقول كذا'] });
  assert.deepEqual(failed.reasons.map(r => r.key), ['check-failed', 'conflict', 'not-reviewed']);
  assert.equal(fc.funderVerification({ study, review: { level: 'high', by: 'سارة', at: '2026-12-14' } }).verified, true);
  assert.equal(fc.funderVerification({ study, review: { level: 'high', by: 'سارة', at: '2026-12-01' } }).verified, false, 'a review older than the check does not approve it');
  assert.equal(fc.funderVerification({ study, review: { level: 'high', by: '', at: '2026-12-14' } }).verified, false, 'a review needs a name');
  assert.equal(fc.funderVerification({ study, confirmation: { confirmed: true, text: 'أكّده الفريق' } }).verified, true);
  assert.equal(fc.funderVerification({ standing: { key: 'apply', source: 'تحقق الفريق (منى)', checkedAt: '2026-12-13' } }).verified, true);
  assert.equal(fc.countsAsOpen({ standing: { key: 'apply' }, verification: { verified: false } }), false);
  assert.equal(fc.countsAsOpen({ standing: { key: 'apply' }, verification: { verified: true } }), true);
  const fit = fitOf({ study: { treatment: 'yes', health: 'yes', supportsCharities: 'yes', channel: 'portal', applicationStatus: 'open' }, standing: { key: 'apply' }, review: { level: 'high', by: 'x', at: '2026-12-14' }, gate: { met: true, unmet: [], conflicts: [], verified: false } });
  assert.equal(fit.level, 'medium');
  assert.equal(fit.label, 'ملاءمة متوسطة', 'no warning label on the fit');
});
