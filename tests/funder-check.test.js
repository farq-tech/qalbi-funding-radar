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
