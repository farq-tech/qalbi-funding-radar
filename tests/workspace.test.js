'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ws = require('../lib/workspace');

test('migrateWorkspace upgrades legacy data without deleting anything', () => {
  const legacy = { version: 1, tasks: [{ title: 'مهمة', relatedId: 12, status: 'مكتملة', updatedAt: '2026-01-01T00:00:00Z' }], needs: 'broken', partners: [null, { name: 'شريك' }], pushSubscriptions: [{ endpoint: 'https://p/1' }, { endpoint: 'https://p/1' }] };
  const { db, changed, notes } = ws.migrateWorkspace(legacy);
  assert.equal(changed, true);
  assert.equal(db.schemaVersion, ws.SCHEMA_VERSION);
  assert.equal(db.tasks[0].relatedId, '12');
  assert.ok(db.tasks[0].id);
  assert.equal(db.tasks[0].completedAt, '2026-01-01T00:00:00Z');
  assert.deepEqual(db.needs, []);
  assert.equal(db._invalid.needs, 'broken');
  assert.deepEqual(db._invalid.partnersItems, [null]);
  assert.equal(db.partners.length, 1);
  assert.equal(db.pushSubscriptions.length, 1);
  assert.deepEqual(db.activity, []);
  assert.ok(notes.length > 0);
  assert.equal(legacy.needs, 'broken', 'input object is not mutated');
  const again = ws.migrateWorkspace(db);
  assert.equal(again.changed, false, 'migration is idempotent');
});

test('migrateWorkspace rejects non-objects', () => {
  assert.throws(() => ws.migrateWorkspace([]));
  assert.throws(() => ws.migrateWorkspace(null));
});

test('findDuplicateDonor matches normalised names and canonical official sites', () => {
  const donors = [{ id: 1, 'الجهة': 'مؤسسة الإحسان', 'رابط الموقع الرسمي': 'https://www.ihsan.org/' }];
  assert.equal(ws.findDuplicateDonor(donors, { 'الجهة': 'مؤسسه الاحسان', 'رابط الموقع الرسمي': '' })?.id, 1);
  assert.equal(ws.findDuplicateDonor(donors, { 'الجهة': 'اسم مختلف', 'رابط الموقع الرسمي': 'http://ihsan.org' })?.id, 1);
  assert.equal(ws.findDuplicateDonor(donors, { 'الجهة': 'جهة أخرى', 'رابط الموقع الرسمي': 'https://other.org' }), null);
  assert.equal(ws.findDuplicateDonor(donors, { 'الجهة': 'مؤسسة الإحسان' }, 1), null);
});

test('trackHistory records only changed fields', () => {
  const history = ws.trackHistory({ status: 'أ', owner: 'س' }, { status: 'ب', owner: 'س', updatedAt: '2026-12-01T00:00:00Z' }, ['status', 'owner']);
  assert.deepEqual(history, [{ at: '2026-12-01T00:00:00Z', changes: { status: { from: 'أ', to: 'ب' } } }]);
  assert.deepEqual(ws.trackHistory({ status: 'أ' }, { status: 'أ' }, ['status']), []);
});

test('integrityReport finds duplicates, broken links, conflicts and untracked work', () => {
  const db = ws.migrateWorkspace({
    needs: [{ id: 'n1', name: 'عمليات القلب' }, { id: 'n2', name: 'عمليات  القلب' }],
    manualOpportunities: [
      { id: 'm1', title: 'منحة أ', opportunityUrl: 'https://a.org/g/1/', status: 'تم التحقق', windowStatus: 'يحتاج تحقق', needId: 'gone' },
      { id: 'm2', title: 'منحة أ مكررة', opportunityUrl: 'http://www.a.org/g/1?utm_source=x', status: 'مرصودة', windowStatus: 'مفتوح', deadline: '2026-01-01' },
    ],
    tasks: [
      { id: 't1', title: 'مهمة', relatedType: 'احتياج', relatedId: 'missing', status: 'جديدة', owner: 'س', dueDate: '2030-01-01' },
      { id: 't2', title: 'بلا مسؤول', status: 'جديدة' },
    ],
    opportunityApplications: { abcdefabcdefabcdefab: { status: 'تم التقديم', date: '' } },
    documents: [{ id: 'd1', displayName: 'القوائم المالية', expiresAt: '2026-01-01', status: 'جاهز', url: '' }],
  }).db;
  const report = ws.integrityReport({ db, donors: [], monitored: [{ id: 'abcdefabcdefabcdefab', opportunityUrl: 'https://a.org/g/1' }], now: new Date('2026-12-06T10:00:00Z') });
  assert.equal(report.duplicates.needs.length, 1);
  assert.equal(report.duplicates.manualOpportunities.length, 1);
  assert.equal(report.duplicates.manualAlsoMonitored.length, 2);
  assert.equal(report.brokenLinks.tasks[0].id, 't1');
  assert.equal(report.brokenLinks.opportunityNeedLinks[0].id, 'm1');
  const issues = report.conflicts.map(item => item.issue).join('\n');
  assert.match(issues, /تم التحقق/);
  assert.match(issues, /انقضاء الموعد/);
  assert.match(issues, /دون تاريخ تقديم/);
  assert.ok(report.untracked.some(item => item.id === 't2'));
  assert.equal(report.documents.expired.length, 1);
  assert.equal(report.documents.readyWithoutLink.length, 1);
  assert.ok(report.summary.duplicates >= 3);
});
