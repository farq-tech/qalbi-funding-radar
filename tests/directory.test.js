'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readWorkbook } = require('../lib/xlsx');
const dir = require('../lib/directory');
const ws = require('../lib/workspace');
const funders = require('../lib/funders');
const { buildXlsx, directoryWorkbook } = require('./helpers/xlsx-fixture');

const REAL_FILE = process.env.DIRECTORY_XLSX || '/tmp/claude-0/s/120573216469/scratchpad/donors-in/donors.xlsx';

const ROWS = [
  { 'المدينة': 'الرياض', 'المنطقة': 'الرياض', 'اسم الجهة': 'مؤسسة الاختبار الصحية الخيرية', 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': 'دعم البرامج الصحية / البرامج التعليمية', 'الهاتف': '011 1234567 فاكس 011 7654321', 'الموقع الإلكتروني': 'https://health-test.example.sa/', 'البريد الإلكتروني': 'info@health-test.example.sa', 'المصدر': 'وورد 1445، صفر 1447 (+2)' },
  { 'المدينة': '', 'المنطقة': '', 'اسم الجهة': 'وقف الاختبار', 'النوع': 'وقف', 'تدعم الجمعيات؟': 'الجمعيات الخيرية', 'الموقع الإلكتروني': 'niaco http://waqf-test.example.com', 'المصدر': 'دليل 2027' },
  { 'المدينة': 'الدمام', 'المنطقة': 'المنطقة الشرقية', 'اسم الجهة': 'شركة الشرقية للاختبار', 'النوع': 'شركة', 'مجالات الدعم': 'دعم البرامج الاجتماعية', 'قيد النطاق الجغرافي': 'الدعم داخل المنطقة الشرقية فقط', 'الموقع الإلكتروني': 'https://a.example.com ، https://b.example.org/', 'المصدر': 'تمكين' },
  { 'المدينة': 'جدة', 'المنطقة': 'مكة المكرمة', 'اسم الجهة': 'مؤسسة تحفيظ الاختبار', 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': 'جمعيات تحفيظ القرآن / المجال الشرعي والتعليمي والدعوي والقرآن الكريم', 'حساب التواصل': 'https://x.com/tahfeez_test', 'المصدر': 'مجموعة جهات 2026، المجال الشرعي' },
  { 'المدينة': 'جدة', 'المنطقة': 'مكة المكرمة', 'اسم الجهة': 'مؤسسة الاختبار الصحيه الخيريه', 'النوع': 'مؤسسة خيرية', 'المصدر': 'صفر 1447' },
  { 'اسم الجهة': '', 'النوع': 'شركة', 'المصدر': 'صف بلا اسم' },
];

function parseFixture(rows = ROWS, options) { return dir.parseDirectory(directoryWorkbook(rows, options)); }
function seededDb() {
  const db = ws.emptyWorkspace();
  let n = 0;
  funders.applyFunderSeed(db, { fixedDonors: [], newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return db;
}

test('xlsx reader: shared strings (rich and phonetic runs), inline strings, numbers, sparse cells, stored and deflated zips', () => {
  for (const deflate of [true, false]) {
    const buffer = buildXlsx({ 'أخرى': [['x']], 'ورقة': [['اسم & «جهة»', '', 42], [], ['', 'ب', 'ج'], ['د', 'ه', 'و']] }, { deflate });
    const book = readWorkbook(buffer);
    assert.deepEqual(book.sheetNames, ['أخرى', 'ورقة']);
    const rows = book.rows('ورقة');
    assert.deepEqual(rows[0], ['اسم & «جهة»', '', '42'], 'rich-text runs joined, phonetic run dropped, entities decoded, number kept as text');
    assert.deepEqual(rows[1], []);
    assert.deepEqual(rows[2], ['', 'ب', 'ج']);
    assert.equal(rows[3][2], 'و');
    assert.equal(book.rows('غير موجودة'), null);
  }
  assert.throws(() => readWorkbook(Buffer.from('not a zip at all, just text')), /Excel/);
});

test('directory sheet: header row found by «اسم الجهة», values trimmed only, blank rows ignored', () => {
  const parsed = parseFixture([{ ...ROWS[0], 'اسم الجهة': '  مؤسسة الاختبار الصحية الخيرية  ' }]);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].rowNumber, 6);
  assert.equal(parsed.rows[0].fields['اسم الجهة'], 'مؤسسة الاختبار الصحية الخيرية');
  assert.equal(parsed.rows[0].fields['الهاتف'], '011 1234567 فاكس 011 7654321', 'kept exactly as written');
  assert.deepEqual(parsed.missingColumns, []);
  assert.throws(() => dir.parseDirectory(buildXlsx({ 'ورقة1': [['a']] })), /قاعدة البيانات/);
});

test('the team file: 433 funders, 311 with websites', { skip: !fs.existsSync(REAL_FILE) && 'real directory file not present' }, () => {
  const parsed = dir.parseDirectory(fs.readFileSync(REAL_FILE));
  assert.equal(parsed.rows.length, 433);
  assert.equal(parsed.rows.filter(row => row.fields['الموقع الإلكتروني']).length, 311);
  assert.ok(parsed.rows.every(row => row.fields['اسم الجهة']));
  const watania = parsed.rows.find(row => row.fields['الموقع الإلكتروني'] === 'niaco http://al-watania.com');
  assert.ok(watania, 'malformed cell kept verbatim');
  assert.equal(dir.extractWebsite(watania.fields['الموقع الإلكتروني']).url, 'http://al-watania.com/');
  const plan = dir.planImport(seededDb(), { parsed });
  assert.equal(plan.summary.rows, 433);
  assert.equal(plan.summary.skipped, 0);
  assert.equal(plan.summary.newFunders + plan.summary.sameName + plan.summary.matched, 433);
});

test('website cells: exact, extracted, bare domain, duplicates, several sites, social, empty', () => {
  assert.deepEqual(dir.extractWebsite('https://www.masf.org.sa/'), { raw: 'https://www.masf.org.sa/', url: 'https://www.masf.org.sa/', status: 'ok', crawl: true, note: '' });
  const niaco = dir.extractWebsite('niaco http://al-watania.com');
  assert.equal(niaco.status, 'extracted'); assert.equal(niaco.url, 'http://al-watania.com/'); assert.equal(niaco.raw, 'niaco http://al-watania.com');
  const bare = dir.extractWebsite('www.sabic.com');
  assert.equal(bare.status, 'extracted'); assert.equal(bare.url, 'https://www.sabic.com/'); assert.match(bare.note, /https/);
  assert.equal(dir.extractWebsite('https://altayyar.info ; https://altayyar.info').url, 'https://altayyar.info/');
  assert.equal(dir.extractWebsite('www.alharbiholding.com.sa Info@alharbiholding.com.sa').url, 'https://www.alharbiholding.com.sa/', 'an e-mail is not a website');
  const two = dir.extractWebsite('https://ehsan.sa ، https://partner.ehsan.sa/');
  assert.equal(two.status, 'needs-fix'); assert.equal(two.crawl, false); assert.match(two.note, /رابط يحتاج تصحيحًا/);
  assert.equal(dir.extractWebsite('لا يوجد').status, 'needs-fix');
  const social = dir.extractWebsite('https://twitter.com/somefoundation');
  assert.equal(social.status, 'social'); assert.equal(social.crawl, false);
  assert.equal(dir.extractWebsite('').status, 'none');
  assert.equal(dir.extractWebsite('http://Rajhiawqaf.org').status, 'ok');
});

test('relevance: every directory funder is «ملائمة»; tags «مجال صحي» and «تدعم الجمعيات» come from the directory text only', () => {
  const health = dir.directoryTags({ 'مجالات الدعم': 'البرامج التعليمية / دعم البرامج الصحية' });
  assert.equal(health.health.label, 'مجال صحي');
  assert.match(health.health.source, /^من الدليل: مجالات الدعم «دعم البرامج الصحية»$/);
  assert.equal(health.supportsCharities, null);
  assert.ok(dir.directoryTags({ 'مجالات الدعم': 'المساهمة في علاج المرضى المحتاجين' }).health);
  assert.ok(dir.directoryTags({ 'مجالات الدعم': 'تأمين الأجهزة والأدوية والمستلزمات الطبية للمرضى' }).health);
  assert.equal(dir.directoryTags({ 'مجالات الدعم': 'طباعة الكتب الإسلامية' }).health, null, '«طباعة» is not «طب»');
  assert.equal(dir.directoryTags({ 'تدعم الجمعيات؟': 'الصحة', 'مجالات الدعم': '' }).health, null, 'only «مجالات الدعم» decides the health tag');
  const supports = dir.directoryTags({ 'تدعم الجمعيات؟': 'الجمعيات الخيرية' });
  assert.equal(supports.supportsCharities.label, 'تدعم الجمعيات');
  assert.match(supports.supportsCharities.source, /الجمعيات الخيرية/);
  assert.deepEqual(dir.directoryTags({}), { health: null, supportsCharities: null });
  assert.equal(dir.RELEVANT, 'ملائمة');
});

test('preview counts: new, same funder twice in the file, matched to an existing funder, skipped with reason, URL flags', () => {
  const db = seededDb();
  const rows = [...ROWS, { 'اسم الجهة': 'مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', 'النوع': 'مؤسسة خيرية', 'المصدر': 'دليل 2027' }, { 'اسم الجهة': 'جهة باسم آخر', 'النوع': 'مؤسسة خيرية', 'الموقع الإلكتروني': 'https://grants.rf.org.sa/' }];
  // rf.org.sa: the seed has https://rf.org.sa/ — a different host (grants.rf.org.sa), so no site match.
  rows.push({ 'اسم الجهة': 'مؤسسة الثميري (اسم مختلف)', 'النوع': 'مؤسسة أهلية', 'الموقع الإلكتروني': 'https://aat.sa/' });
  const plan = dir.planImport(db, { parsed: parseFixture(rows) });
  const by = action => plan.items.filter(item => item.action === action).map(item => item.name);
  assert.deepEqual(by('skipped'), ['']);
  assert.equal(plan.items.find(item => item.action === 'skipped').reason, 'الصف بلا اسم جهة');
  assert.deepEqual(by('same-name'), ['مؤسسة الاختبار الصحيه الخيريه'], 'spelling variants of one name are one funder');
  const matched = plan.items.filter(item => item.action === 'matched');
  assert.deepEqual(matched.map(item => [item.name, item.matchBy]), [['مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', 'name'], ['مؤسسة الثميري (اسم مختلف)', 'site']]);
  assert.equal(plan.summary.newFunders, 5);
  assert.equal(plan.summary.urlNeedsFix, 1);
  assert.equal(plan.summary.urlExtracted, 1);
  assert.equal(plan.summary.socialOnly, 1);
  assert.equal(plan.summary.websites, 5);
});

test('import: provenance, unverified status, nothing invented; re-import changes nothing; existing funders untouched', () => {
  const db = seededDb();
  const before = JSON.parse(JSON.stringify(db.customDonors));
  const rows = [...ROWS, { 'اسم الجهة': 'مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', 'النوع': 'مؤسسة خيرية', 'الهاتف': '011 0000000', 'المصدر': 'دليل 2027' }];
  const parsed = parseFixture(rows);
  const result = dir.applyImport(db, dir.planImport(db, { parsed }), { fileName: 'donors.xlsx', now: '2026-12-08T10:00:00.000Z' });
  assert.equal(result.changed, true);
  assert.deepEqual(result.counts, { created: 4, attached: 2, updated: 0, unchanged: 0, skipped: 1 });
  // Existing funders: byte-for-byte unchanged; the directory row is attached to it.
  for (const funder of before) assert.deepEqual(db.customDonors.find(item => item.id === funder.id), funder);
  const subaie = before.find(item => item.seedKey === 'asf-subaie');
  const attached = Object.values(db.funderDirectory.records).find(record => record.donorId === subaie.id);
  assert.equal(attached.link, 'matched-name');
  assert.equal(attached.fields['الهاتف'], '011 0000000');
  // A created funder: values verbatim, provenance, no invented city/deadline/window.
  const created = db.customDonors.find(item => item['الجهة'] === 'وقف الاختبار');
  assert.equal(created['المدينة'], '');
  assert.equal(created['ملاءمة قلبي'], 'ملائمة', 'every imported funder is relevant');
  assert.equal(db.customDonors.find(item => item['الجهة'] === 'مؤسسة تحفيظ الاختبار')['ملاءمة قلبي'], 'ملائمة');
  assert.equal(created['الموعد النهائي'], undefined);
  assert.equal(created['رابط الموقع الرسمي'], 'http://waqf-test.example.com/');
  assert.equal(created['المصدر/التحقق'], 'دليل الجهات المانحة (ملف الفريق) — المصدر كما ورد: «دليل 2027»');
  const record = db.funderDirectory.records[created.directoryKey];
  assert.equal(record.status, 'غير متحقق');
  assert.equal(record.provenance, 'دليل الجهات المانحة (ملف الفريق)');
  assert.equal(record.originalSource, 'دليل 2027');
  assert.equal(record.fields['الموقع الإلكتروني'], 'niaco http://waqf-test.example.com', 'the cell itself is kept as written');
  assert.equal(db.customDonors.find(item => item['الجهة'] === 'شركة الشرقية للاختبار')['رابط الموقع الرسمي'], '', 'an ambiguous cell is not crawled');
  assert.equal(db.customDonors.find(item => item['الجهة'] === 'مؤسسة تحفيظ الاختبار')['رابط الموقع الرسمي'], '', 'social-only funder is not crawled');
  const twice = Object.values(db.funderDirectory.records).filter(item => item.donorId === db.customDonors.find(d => d['الجهة'] === 'مؤسسة الاختبار الصحية الخيرية').id);
  assert.equal(twice.length, 2, 'both rows of the same funder attached to one record');
  assert.equal(db.funderDirectory.imports.length, 1);

  const snapshot = JSON.stringify(db);
  const again = dir.applyImport(db, dir.planImport(db, { parsed }), { now: '2026-12-09T10:00:00.000Z' });
  assert.equal(again.changed, false);
  assert.equal(JSON.stringify(db), snapshot, 're-importing the same file changes nothing at all');
});

test('a newer file updates directory fields but never the team\'s edits', () => {
  const db = seededDb();
  dir.applyImport(db, dir.planImport(db, { parsed: parseFixture() }), { now: '2026-12-08T10:00:00.000Z' });
  const funder = db.customDonors.find(item => item['الجهة'] === 'مؤسسة الاختبار الصحية الخيرية');
  db.donorUpdates[String(funder.id)] = { 'رابط الموقع الرسمي': 'https://team-corrected.example.sa/', 'آخر تحقق': '2026-12-08', 'آخر تحقق بواسطة الجمعية': 'سارة', 'ملاءمة قلبي': 'غير ملائمة: قرار الفريق' };
  const newer = ROWS.map(row => row['اسم الجهة'] === 'مؤسسة الاختبار الصحية الخيرية' ? { ...row, 'الهاتف': '011 9999999', 'الموقع الإلكتروني': 'https://health-new.example.sa/' } : row);
  const plan = dir.planImport(db, { parsed: parseFixture(newer) });
  const updated = plan.items.filter(item => item.action === 'updated');
  assert.equal(updated.length, 1);
  assert.deepEqual(updated[0].changed, ['الهاتف', 'الموقع الإلكتروني']);
  const result = dir.applyImport(db, plan, { now: '2026-12-20T10:00:00.000Z' });
  assert.equal(result.counts.updated, 1);
  const record = db.funderDirectory.records[funder.directoryKey];
  assert.equal(record.fields['الهاتف'], '011 9999999');
  assert.equal(record.history[0].changed.length, 2);
  assert.equal(funder['رابط الموقع الرسمي'], 'https://health-new.example.sa/', 'the directory mirror follows the file');
  assert.deepEqual(db.donorUpdates[String(funder.id)]['رابط الموقع الرسمي'], 'https://team-corrected.example.sa/', 'the team correction still wins');
  assert.equal(db.donorUpdates[String(funder.id)]['آخر تحقق بواسطة الجمعية'], 'سارة');
  const shown = { ...funder, ...db.donorUpdates[String(funder.id)] };
  assert.equal(shown['رابط الموقع الرسمي'], 'https://team-corrected.example.sa/');
  assert.equal(shown['ملاءمة قلبي'], 'غير ملائمة: قرار الفريق', 'the team\'s relevance stays');
  assert.equal(funder['ملاءمة قلبي'], 'ملائمة', 'a newer file does not rewrite the relevance field');
});

test('monitor rotation: every site at least weekly, «مجال صحي» every cycle, never-checked first, a run never exceeds the batch', () => {
  const now = Date.parse('2026-12-08T12:00:00Z'), day = 86400000, cycle = day;
  assert.equal(dir.tierFor([{ fields: { 'مجالات الدعم': 'دعم البرامج الصحية' } }]), 'health');
  assert.equal(dir.tierFor([{ fields: { 'مجالات الدعم': 'البيئة' } }]), 'weekly');
  assert.equal(dir.tierFor([]), 'weekly');
  const sources = [], state = {};
  for (let i = 0; i < 30; i++) sources.push({ id: `h${i}`, tier: 'health' });
  for (let i = 0; i < 200; i++) sources.push({ id: `w${i}`, tier: 'weekly' });
  const first = dir.selectDirectoryBatch(sources, state, { now, cycleMs: cycle, batch: 25 });
  assert.equal(first.length, 25);
  assert.ok(first.every(id => id.startsWith('h')), 'never-checked «مجال صحي» first');
  for (const s of sources) state[s.id] = { lastAttemptAt: new Date(now - 2 * day).toISOString() };
  const later = dir.selectDirectoryBatch(sources, state, { now, cycleMs: cycle, batch: 1000 });
  assert.equal(later.length, 30); assert.ok(later.every(id => id.startsWith('h')), 'after two days only health is due');
  for (const s of sources) state[s.id] = { lastAttemptAt: new Date(now - 7 * day).toISOString() };
  assert.equal(dir.selectDirectoryBatch(sources, state, { now, cycleMs: cycle, batch: 1000 }).length, 230, 'after a week everything is due');
  assert.equal(dir.selectDirectoryBatch(sources, state, { now, cycleMs: cycle, batch: 7 }).length, 7);
  for (let i = 0; i < 30; i++) state[`h${i}`] = { lastAttemptAt: new Date(now - day).toISOString() };
  state.w5 = { lastAttemptAt: new Date(now - 12 * day).toISOString() };
  assert.equal(dir.selectDirectoryBatch(sources, state, { now, cycleMs: cycle, batch: 1 })[0], 'w5', 'the most overdue first, so weekly sites never starve');
  assert.equal(dir.nextDueAt('weekly', '2026-12-01T00:00:00.000Z', cycle), '2026-12-08T00:00:00.000Z');
  assert.equal(dir.nextDueAt('health', '2026-12-01T00:00:00.000Z', cycle), '2026-12-02T00:00:00.000Z');
  // Simulated week: 230 sites, 25 per run, a run every 3 hours plus the daily cycle: every site is checked within 7 days.
  const sim = {}, checked = new Map();
  for (let t = now; t < now + 7 * day; t += 3 * 3600000) for (const id of dir.selectDirectoryBatch(sources, sim, { now: t, cycleMs: cycle, batch: 25 })) { sim[id] = { lastAttemptAt: new Date(t).toISOString() }; checked.set(id, (checked.get(id) || 0) + 1); }
  assert.equal(checked.size, 230);
  assert.ok(sources.filter(s => s.tier === 'health').every(s => checked.get(s.id) >= 6), 'health sites about daily');
  assert.ok(dir.weeklyCapacity({ batch: 25, cycleMs: day, tickMs: 3 * 3600000 }) >= 230);
});

test('contacts: dialable numbers exclude fax; e-mails read from noisy cells', () => {
  assert.deepEqual(dir.phoneNumbers('016 3355557 فاكس 016 33555588'), ['0163355557']);
  assert.deepEqual(dir.phoneNumbers('(+966) 16316-5555 فاكس (+966) 16381-6041'), ['+966163165555']);
  assert.deepEqual(dir.emailAddresses('​​SipchemCSR@sipchem.com ; المسؤولية المجتمعية CSR@sipchem.com'), ['SipchemCSR@sipchem.com', 'CSR@sipchem.com']);
});
