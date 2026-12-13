'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-study-'));
const STUDIES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-bundled-'));
Object.assign(process.env, { DATA_DIR, STUDIES_DIR, LOG_SILENT: '1', MONITOR_DISABLED: '1', MONITOR_HOST_INTERVAL_MS: '0' });
delete process.env.DONORS_FILE;
const app = require('../server');
const monitor = require('../monitor');
const directory = require('../lib/directory');
const study = require('../lib/site-study');
const { directoryWorkbook } = require('./helpers/xlsx-fixture');

// Directory numbers «م» follow row order: 1 alpha, 2 beta, 3 gamma, 4 السبيعي (matched to the team's funder).
const ROWS = [
  { 'المدينة': 'الرياض', 'اسم الجهة': 'مؤسسة alpha الخيرية', 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': 'البيئة', 'الموقع الإلكتروني': 'https://alpha.example.org/', 'المصدر': 'دليل' },
  { 'المدينة': 'جدة', 'اسم الجهة': 'مؤسسة beta الخيرية', 'النوع': 'وقف', 'مجالات الدعم': 'التعليم', 'الموقع الإلكتروني': 'https://beta.example.org/', 'المصدر': 'دليل' },
  { 'المدينة': 'أبها', 'اسم الجهة': 'مؤسسة gamma', 'النوع': 'وقف', 'المصدر': 'دليل' },
  { 'اسم الجهة': 'مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': 'الصحة', 'الموقع الإلكتروني': 'https://asf.org.sa/', 'المصدر': 'دليل' },
];
const entry = (over = {}) => ({
  no: 1, name: 'مؤسسة alpha الخيرية', official_site: 'https://alpha.example.org/', site_status: 'ok', official_name: 'مؤسسة ألفا', entity_type_on_site: 'مؤسسة مانحة أهلية',
  funds_what: 'تدعم برامج علاج المرضى عبر الجمعيات المسجلة.', health_support: 'yes', health_evidence: '«دعم البرامج الصحية»', heart_or_treatment_support: 'yes', treatment_evidence: '«علاج المرضى»',
  supports_charities: 'yes', geographic_scope: 'المملكة', eligibility: ['جمعية مسجلة في المركز الوطني'], application_channel: 'portal', application_url: 'https://alpha.example.org/apply',
  application_notes: 'التسجيل في البوابة ثم رفع المشروع', cycle_or_window: 'دورتان في السنة', open_now: 'yes', deadline: '30 جمادى الآخرة 1448هـ', grant_size: 'غير معلن',
  required_documents: ['شهادة التسجيل'], official_contacts: { email: 'info@alpha.example.org', phone: '0111234567', contact_page: 'https://alpha.example.org/contact' },
  monitor_url: 'https://alpha.example.org/news', latest_dated_item: '2026-11-01 إعلان دورة', fit_for_qalbi: 'تدعم العلاج عبر الجمعيات.', next_step: 'التسجيل في بوابة ألفا ثم التقديم في الدورة القادمة',
  evidence: ['دعم البرامج الصحية'], sources: ['https://alpha.example.org/about', 'javascript:alert(1)', 'https://alpha.example.org/apply'], checked_at: '2026-12-07', confidence: 'high', ...over,
});
const jsonl = items => items.map(item => JSON.stringify(item)).join('\n');

test('reading study files: JSON Lines with a broken line, a merged JSON array, empty files', () => {
  const out = study.parseStudyFiles([{ name: 'batch-1.jsonl', text: `${JSON.stringify(entry())}\n{broken\n\n${JSON.stringify(entry({ no: 2 }))}` }, { name: 'merged.json', text: JSON.stringify([entry({ no: 3 }), 5]) }, { name: 'empty.jsonl', text: ' ' }]);
  assert.equal(out.entries.length, 3);
  assert.deepEqual(out.errors.map(e => [e.file, e.line]), [['batch-1.jsonl', 2], ['merged.json', 2], ['empty.jsonl', 0]]);
  assert.throws(() => study.parseStudyFiles([]), /ملف دراسة/);
});

test('a study is kept as written; only URLs and enumerations are checked; social monitor pages are not used', () => {
  const s = study.normalizeStudy(entry({ monitor_url: 'https://x.com/alpha', health_support: 'YES', application_url: 'ftp://x', checked_at: '2026-02-30' }));
  assert.equal(s.fundsWhat, entry().funds_what);
  assert.equal(s.deadline, '30 جمادى الآخرة 1448هـ', 'Hijri dates stay as stated; nothing is converted');
  assert.equal(s.health, 'yes');
  assert.equal(s.applicationUrl, null);
  assert.equal(s.monitorUrl, null); assert.equal(s.monitorUrlRejected, true);
  assert.deepEqual(s.sources, ['https://alpha.example.org/about', 'https://alpha.example.org/apply']); assert.equal(s.sourcesDropped, 1);
  assert.equal(s.checkedAt, '', 'an impossible date is not a date');
});

function workspaceWithDirectory() {
  const db = { customDonors: [], donorUpdates: {} };
  const parsed = directory.parseDirectory(directoryWorkbook(ROWS));
  directory.applyImport(db, directory.planImport(db, { parsed }), { now: '2026-12-01T00:00:00.000Z' });
  return db;
}

test('matching: by number and name; a number that names another funder is refused; name alone only when the number is absent and the name is unique; latest of duplicates', () => {
  const db = workspaceWithDirectory();
  const parsed = study.parseStudyFiles([{ name: 'b.jsonl', text: jsonl([
    entry(),
    entry({ no: 2, name: 'مؤسسة  بيتا' }),
    entry({ no: 99, name: 'مؤسسة beta الخيرية', checked_at: '2026-12-05' }),
    entry({ no: 3, name: 'مؤسسة gamma', checked_at: '' }),
    entry({ no: 1, name: 'مؤسسة alpha الخيرية', checked_at: '2026-12-08', next_step: 'أحدث' }),
    entry({ no: 77, name: 'جهة غير موجودة' }),
  ]) }]);
  const plan = study.planStudyImport(db, parsed);
  const by = name => plan.items.filter(i => i.name === name);
  assert.equal(by('مؤسسة  بيتا')[0].action, 'skipped'); assert.match(by('مؤسسة  بيتا')[0].reason, /لجهة أخرى/);
  assert.equal(by('مؤسسة beta الخيرية')[0].action, 'new'); assert.equal(by('مؤسسة beta الخيرية')[0].matchBy, 'name');
  assert.match(by('مؤسسة gamma')[0].reason, /checked_at/);
  assert.match(by('جهة غير موجودة')[0].reason, /لا توجد جهة/);
  const alpha = by('مؤسسة alpha الخيرية');
  assert.deepEqual(alpha.map(i => i.action).sort(), ['new', 'skipped']);
  assert.equal(alpha.find(i => i.action === 'new').study.nextStep, 'أحدث', 'the latest study of a funder wins');
  assert.deepEqual({ n: plan.summary.newStudies, s: plan.summary.skipped }, { n: 2, s: 4 });

  const before = JSON.stringify(db.customDonors);
  const applied = study.applyStudyImport(db, plan, { fileNames: ['b.jsonl'], now: '2026-12-08T10:00:00.000Z' });
  assert.deepEqual(applied.counts, { added: 2, updated: 0, unchanged: 0, older: 0, skipped: 4 });
  assert.equal(JSON.stringify(db.customDonors), before, 'funder fields are never changed by a study');
  assert.equal(db.funderDirectory.studyImports.length, 1);
  // Same files again: nothing changes. An older study does not replace a newer one.
  const again = study.applyStudyImport(db, study.planStudyImport(db, parsed));
  assert.equal(again.changed, false);
  const older = study.planStudyImport(db, study.parseStudyFiles([{ name: 'old.jsonl', text: jsonl([entry({ checked_at: '2026-10-01' })]) }]));
  assert.equal(older.items[0].action, 'older');
  const newer = study.planStudyImport(db, study.parseStudyFiles([{ name: 'new.jsonl', text: jsonl([entry({ checked_at: '2026-12-09', open_now: 'no' })]) }]));
  assert.equal(newer.items[0].action, 'updated');
  const near = study.planStudyImport(db, study.parseStudyFiles([{ name: 'n.jsonl', text: jsonl([entry({ no: 3, name: 'مؤسسة gama' })]) }]));
  assert.deepEqual([near.items[0].action, near.items[0].matchBy, near.summary.matchedSimilarName], ['new', 'number-similar-name', 1], 'same number, a name one letter apart');
  // A later directory import keeps the studies.
  directory.applyImport(db, directory.planImport(db, { parsed: directory.parseDirectory(directoryWorkbook(ROWS.map(r => ({ ...r, 'العنوان': 'جديد' })))) }));
  assert.equal(Object.keys(db.funderDirectory.studies).length, 2);
});

test('monitoring page: team URL wins; the study page replaces the directory home page; a team funder keeps its own page', () => {
  const records = [{ website: { crawl: true, url: 'https://alpha.example.org/' } }];
  const withStudy = { study: { monitorUrl: 'https://alpha.example.org/news' } };
  const dirDonor = { directoryKey: 'k', 'رابط الموقع الرسمي': 'https://alpha.example.org/' };
  assert.deepEqual(study.monitoringUrl({ donor: dirDonor, records, entry: withStudy }), { url: 'https://alpha.example.org/news', from: 'study' });
  assert.deepEqual(study.monitoringUrl({ donor: dirDonor, records, entry: null }), { url: 'https://alpha.example.org/', from: 'directory' });
  assert.deepEqual(study.monitoringUrl({ donor: { ...dirDonor, 'رابط مصدر الرصد': 'https://team.example/' }, records, entry: withStudy, teamUpdate: { 'رابط مصدر الرصد': 'https://team.example/' } }), { url: 'https://team.example/', from: 'team' });
  assert.deepEqual(study.monitoringUrl({ donor: { 'رابط الموقع الرسمي': 'https://own.example/' }, records, entry: withStudy }), { url: 'https://own.example/', from: 'team' });
  assert.deepEqual(study.monitoringUrl({ donor: {}, records, entry: withStudy }), { url: 'https://alpha.example.org/news', from: 'study' });
  const e = { study: { checkedAt: '2026-12-07' } };
  assert.equal(study.studyConfirmation({}, e).text, 'من الموقع الرسمي في 2026-12-07');
  assert.equal(study.studyConfirmation({ 'آخر تحقق': '2026-12-01', 'آخر تحقق بواسطة الجمعية': 'سارة' }, e).confirmed, false, 'a check before the study does not confirm it');
  assert.equal(study.studyConfirmation({ 'آخر تحقق': '2026-12-08', 'آخر تحقق بواسطة الجمعية': 'سارة' }, e).confirmed, true);
});

// ---------------------------------------------------------------- through the API
let base, server;
test.before(async () => {
  await app.seedStoredWorkspace();
  server = app.createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server?.close());
async function call(method, url, body) {
  const response = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

test('API: study preview then import; card data names the official site and date until the team confirms; monitor uses monitor_url; team fields untouched', async () => {
  const files = [{ name: 'batch-1.jsonl', text: jsonl([entry(), entry({ no: 4, name: 'مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', monitor_url: 'https://asf.org.sa/news', health_support: 'unclear', heart_or_treatment_support: 'no', application_channel: 'email', open_now: 'unclear' })]) }, { name: 'merged.json', text: JSON.stringify([entry({ no: 2, name: 'مؤسسة beta الخيرية', health_support: 'no', heart_or_treatment_support: 'no', monitor_url: null, application_channel: 'غير معلن', open_now: 'no' })]) }];
  const early = await call('POST', '/api/directory/study/preview', { files });
  assert.equal(early.body.summary.skipped, 3, 'before the directory is imported nothing matches');
  assert.match(early.body.skipped[0].reason, /لم يُستورد دليل الجهات/);

  const xlsx = directoryWorkbook(ROWS);
  assert.equal((await fetch(`${base}/api/directory/import`, { method: 'POST', body: xlsx, headers: { 'content-type': 'application/octet-stream' } })).status, 200);
  const donorsBefore = (await call('GET', '/api/donors')).body;
  const preview = await call('POST', '/api/directory/study/preview', { files });
  assert.equal(preview.status, 200);
  assert.deepEqual([preview.body.summary.newStudies, preview.body.summary.health, preview.body.summary.portal, preview.body.summary.openNow, preview.body.summary.monitorUrls], [3, 1, 1, 1, 2]);
  assert.equal((await call('GET', '/api/directory')).body.summary.study.funders, 0, 'the preview saves nothing');

  const imported = await call('POST', '/api/directory/study/import', { files });
  assert.equal(imported.body.changed, true); assert.match(imported.body.safetyBackup, /^qalbi-backup-/);
  assert.deepEqual((await call('GET', '/api/donors')).body, donorsBefore, 'no funder field changes');
  assert.equal((await call('POST', '/api/directory/study/import', { files })).body.changed, false, 're-import changes nothing');

  const view = (await call('GET', '/api/directory')).body;
  const alpha = donorsBefore.find(d => d['الجهة'] === 'مؤسسة alpha الخيرية'), subaie = donorsBefore.find(d => d.seedKey === 'asf-subaie');
  const st = view.funders[alpha.id].study;
  assert.equal(st.label, 'دراسة الموقع الرسمي'); assert.equal(st.checkedAt, '2026-12-07');
  assert.equal(st.confirmation.text, 'من الموقع الرسمي في 2026-12-07');
  assert.equal(st.health, 'yes'); assert.equal(st.channel, 'portal'); assert.equal(st.openNow, 'yes');
  assert.equal(view.summary.study.funders, 3);
  assert.equal(view.funders[alpha.id].monitor.url, 'https://alpha.example.org/news');
  assert.equal(view.funders[subaie.id].monitor.url, subaie['رابط مصدر الرصد'] || subaie['رابط الموقع الرسمي'], 'the team funder keeps its own page');

  const alphaSource = (await monitor._test.sources()).find(s => s.donorId === alpha.id);
  assert.equal(alphaSource.url, 'https://alpha.example.org/news'); assert.equal(alphaSource.tier, 'health', 'health support on the site puts the funder in the health tier');

  await call('POST', `/api/donors/${alpha.id}/verify`, { by: 'سارة' });
  const after = (await call('GET', '/api/directory')).body.funders[alpha.id].study.confirmation;
  assert.equal(after.confirmed, true); assert.match(after.text, /أكّده الفريق/);
  const workspace = (await call('GET', '/api/workspace')).body;
  assert.ok(workspace.activity.some(a => a.action === 'import-study'));
});

test('bundled studies/*.jsonl import once at startup with a safety backup, then report unchanged', async () => {
  fs.writeFileSync(path.join(STUDIES_DIR, 'bundle.jsonl'), jsonl([entry({ no: 3, name: 'مؤسسة gamma', official_site: 'https://gamma.example.org/', monitor_url: null })]));
  const first = await app.importBundledStudies();
  assert.equal(first.applied, true);
  assert.ok(first.safetyBackup);
  const second = await app.importBundledStudies();
  assert.deepEqual([second.applied, second.reason], [false, 'unchanged']);
});

test('API: «اليوم» returns steps, the month line, the pipeline, the calendar and fit on every funder', async () => {
  const focus = await call('GET', '/api/focus');
  assert.equal(focus.status, 200);
  for (const key of ['steps', 'monthly', 'pipeline', 'calendar', 'matches', 'alerts', 'counts']) assert.ok(key in focus.body, key);
  assert.ok(focus.body.steps.length <= 5);
  assert.equal(focus.body.pipeline.columns.length, 5);
  const dir = await call('GET', '/api/directory');
  assert.ok(Object.values(dir.body.funders).every(f => f.fit && f.fit.level), 'every funder carries its fit');
  assert.equal((await call('GET', '/api/focus/letter?case=nope&funder=1')).status, 404);
});

test('API: the team settles an undecided fit, the queue shrinks, a team «high» waits for the three conditions, and clearing it brings the evidence back', async () => {
  const before = (await call('GET', '/api/focus')).body.review;
  assert.ok(before && Number.isInteger(before.total));
  const dir = (await call('GET', '/api/directory')).body;
  const id = Object.keys(dir.funders).find(k => dir.funders[k].fit.level === 'unknown');
  assert.ok(id, 'there is an undecided funder');
  assert.equal((await call('PUT', `/api/donors/${id}/fit`, { level: 'maybe' })).status, 400);
  assert.equal((await call('PUT', `/api/donors/999999/fit`, { level: 'high' })).status, 404);
  const saved = await call('PUT', `/api/donors/${id}/fit`, { level: 'high', by: 'سارة' });
  assert.equal(saved.status, 200); assert.equal(saved.body.level, 'high');
  const fit = (await call('GET', '/api/directory')).body.funders[id].fit;
  // A team «high» still needs the three official-site conditions; without them it shows as medium and names what is missing.
  assert.equal(fit.level, 'medium'); assert.equal(fit.cappedFrom, 'high'); assert.match(fit.label, /قرار الفريق/); assert.equal(fit.evidenceLevel, 'unknown'); assert.equal(fit.review.by, 'سارة'); assert.equal(fit.review.level, 'high');
  assert.ok(fit.unmet.length > 0);
  assert.equal((await call('GET', '/api/focus')).body.review.total, before.total - 1);
  assert.equal((await call('PUT', `/api/donors/${id}/fit`, { level: 'none', by: 'سارة' })).status, 200);
  assert.equal((await call('GET', '/api/directory')).body.funders[id].fit.label, 'لا تناسب · قرار الفريق');
  assert.equal((await call('DELETE', `/api/donors/${id}/fit`)).status, 200);
  assert.equal((await call('GET', '/api/directory')).body.funders[id].fit.level, 'unknown');
});

test('API: the monthly board report gives the radar month; Qalbi totals are left out when the link is off', async () => {
  const r = await call('GET', '/api/board-report');
  assert.equal(r.status, 200);
  assert.match(r.body.month, /^\d{4}-\d{2}$/);
  for (const key of ['line', 'sent', 'accepted', 'rejected', 'totals', 'funders']) assert.ok(key in r.body, key);
  assert.equal(r.body.qalbi, null); assert.equal(r.body.qalbiStatus, 'off');
  assert.equal((await call('GET', '/api/board-report?month=2999-01')).status, 400);
  assert.equal((await call('GET', '/api/board-report?month=2026-01')).body.month, '2026-01');
});
