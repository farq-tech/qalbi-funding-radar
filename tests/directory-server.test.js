'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-directory-'));
Object.assign(process.env, { DATA_DIR, LOG_SILENT: '1', MONITOR_DISABLED: '1', MONITOR_HOST_INTERVAL_MS: '0', MONITOR_DIRECTORY_BATCH: '3' });
delete process.env.DONORS_FILE;
const app = require('../server');
const monitor = require('../monitor');
const { directoryWorkbook } = require('./helpers/xlsx-fixture');

const SITES = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'];
const ROWS = [
  ...SITES.map((name, i) => ({ 'المدينة': 'الرياض', 'المنطقة': 'الرياض', 'اسم الجهة': `مؤسسة ${name} الخيرية`, 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': i < 2 ? 'دعم البرامج الصحية' : i < 4 ? 'دعم البرامج الاجتماعية' : 'البيئة', 'الهاتف': '011 1234567', 'الموقع الإلكتروني': `https://${name}.example.org/`, 'المصدر': 'وورد 1445' })),
  { 'اسم الجهة': 'مؤسسة عبد الله بن إبراهيم السبيعي الخيرية', 'النوع': 'مؤسسة خيرية', 'مجالات الدعم': 'الصحة', 'الموقع الإلكتروني': 'https://asf.org.sa/', 'المصدر': 'دليل 2027' },
  { 'اسم الجهة': 'وقف بلا موقع', 'النوع': 'وقف', 'حساب التواصل': 'https://x.com/waqf_test', 'المصدر': 'صفر 1447' },
];
const FILE = directoryWorkbook(ROWS);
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
async function upload(url, buffer = FILE) {
  const response = await fetch(base + url, { method: 'POST', body: buffer, headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('دليل.xlsx') } });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

test('import through the API: preview first, then import after a backup; re-import changes nothing; existing funder untouched', async () => {
  const donorsBefore = (await call('GET', '/api/donors')).body;
  const subaie = donorsBefore.find(item => item.seedKey === 'asf-subaie');
  assert.ok(subaie);
  assert.equal((await upload('/api/directory/preview', Buffer.from('plain text'))).status, 400);

  const preview = await upload('/api/directory/preview');
  assert.equal(preview.status, 200);
  assert.equal(preview.body.summary.rows, 8);
  assert.equal(preview.body.summary.newFunders, 7);
  assert.equal(preview.body.summary.matched, 1);
  assert.equal(preview.body.matched[0].matchedName, subaie['الجهة']);
  assert.equal(preview.body.summary.health, 3, 'alpha, beta and the matched funder mention health');
  assert.equal(preview.body.summary.funders, 8);
  assert.deepEqual(preview.body.summary.monitorTiers, { health: 2, weekly: 4 });
  assert.equal(preview.body.summary.monitoredSites, 6);
  assert.equal((await call('GET', '/api/donors')).body.length, donorsBefore.length, 'the preview saves nothing');

  const imported = await upload('/api/directory/import');
  assert.equal(imported.status, 200);
  assert.equal(imported.body.changed, true);
  assert.deepEqual(imported.body.counts, { created: 7, attached: 1, updated: 0, unchanged: 0, skipped: 0 });
  assert.match(imported.body.safetyBackup, /^qalbi-backup-/);
  const donorsAfter = (await call('GET', '/api/donors')).body;
  assert.equal(donorsAfter.length, donorsBefore.length + 7);
  assert.deepEqual(donorsAfter.find(item => item.id === subaie.id), subaie, 'the matched funder is unchanged');
  const workspace = (await call('GET', '/api/workspace')).body;
  assert.equal(workspace.activity[0].type, 'funder-directory');

  const again = await upload('/api/directory/import');
  assert.equal(again.body.changed, false);
  assert.equal((await upload('/api/directory/preview')).body.nothingToDo, true);
  assert.equal((await call('GET', '/api/donors')).body.length, donorsAfter.length);

  const view = (await call('GET', '/api/directory')).body;
  assert.equal(view.records.length, 8);
  assert.equal(view.summary.funders, 8);
  assert.ok(view.funders[subaie.id].tags.health);
  assert.equal(view.funders[subaie.id].relevance, subaie['ملاءمة قلبي'] || '', 'the matched funder keeps its own relevance field');
  assert.equal(view.funders[subaie.id].monitor.tier, 'normal', 'a funder the team had keeps the normal cycle');
  const alpha = donorsAfter.find(item => item['الجهة'] === 'مؤسسة alpha الخيرية');
  assert.equal(view.funders[alpha.id].monitor.tier, 'health');
  assert.equal(view.funders[alpha.id].relevance, 'ملائمة');
  assert.equal(view.summary.funders, 8);
  assert.equal(view.funders[alpha.id].monitor.lastResult, 'never-checked');
  const noSite = donorsAfter.find(item => item['الجهة'] === 'وقف بلا موقع');
  assert.equal(view.funders[noSite.id].monitor.status, 'social-only');
  assert.match(view.typoNote, /أخطاء طباعية/);
});

test('tracking: marking verified sets «آخر تحقق»; the existing status flow applies', async () => {
  const alpha = (await call('GET', '/api/donors')).body.find(item => item['الجهة'] === 'مؤسسة alpha الخيرية');
  assert.equal((await call('POST', `/api/donors/${alpha.id}/verify`, {})).status, 400);
  const verified = await call('POST', `/api/donors/${alpha.id}/verify`, { by: 'سارة' });
  assert.equal(verified.status, 200);
  const updated = (await call('GET', '/api/donors')).body.find(item => item.id === alpha.id);
  assert.match(updated['آخر تحقق'], /^20\d{2}-\d{2}-\d{2}$/);
  assert.equal(updated['آخر تحقق بواسطة الجمعية'], 'سارة');
  assert.equal(updated['الجهة'], 'مؤسسة alpha الخيرية');
  const unlinked = await call('PUT', `/api/applications/${alpha.id}`, { status: 'قيد التجهيز', date: '', owner: '', reference: '' });
  assert.equal(unlinked.status, 400, 'a request is linked to a case before it is prepared');
  assert.match(unlinked.body.error, /اربط الطلب بالحالة/);
  const need = await call('POST', '/api/needs', { name: 'حالة تتبع الجهات' });
  const status = await call('PUT', `/api/applications/${alpha.id}`, { status: 'قيد التجهيز', date: '', owner: '', reference: '', needId: need.body.id });
  assert.equal(status.status, 200, 'the existing status flow applies to directory funders');
  assert.equal(status.body.needId, need.body.id);
});

test('monitor: directory funders get tiers and a directory run fetches at most the batch', async () => {
  const list = await monitor._test.sources();
  const tiered = list.filter(source => source.tier);
  assert.equal(tiered.length, 6);
  assert.ok(!list.some(source => source.url.includes('x.com')), 'social accounts are not crawled');
  const fetched = [];
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    url = String(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    fetched.push(url);
    return new Response(`<html><body><p>${'صفحة جهة مانحة تجريبية فيها نص كافٍ ليُقرأ كمحتوى حقيقي وليس صفحة محجوبة. '.repeat(3)}</p><a href="/about">من نحن</a></body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  try {
    const statusBefore = (await monitor._test.readState()).status;
    await monitor.runMonitor(null, { directoryOnly: true });
    assert.equal(fetched.length, 3, 'bounded by MONITOR_DIRECTORY_BATCH');
    assert.ok(fetched.every(url => /(alpha|beta|gamma|delta|epsilon|zeta)\.example\.org/.test(url)), 'only directory sites in a directory run');
    assert.ok(fetched.some(url => url.includes('alpha')) && fetched.some(url => url.includes('beta')), '«مجال صحي» first');
    const state = await monitor._test.readState();
    assert.equal(state.status.directoryRun.scanned, 3);
    assert.equal(state.status.scanned, statusBefore.scanned, 'the last full scan figures are kept');
    const checked = Object.values(state.sources).filter(item => item.tier);
    assert.equal(checked.length, 3);
    assert.ok(checked.every(item => item.lastResult === 'success' && item.lastAttemptAt));
    fetched.length = 0;
    await monitor.runMonitor(null, { directoryOnly: true });
    assert.equal(fetched.length, 3);
    assert.ok(!fetched.some(url => url.includes('alpha')), 'checked sources wait for their interval');
    fetched.length = 0;
    await monitor.runMonitor(null, { directoryOnly: true });
    assert.equal(fetched.length, 0, 'all six checked: nothing due, nothing fetched');
  } finally { globalThis.fetch = original; }
  const view = (await call('GET', '/api/directory')).body;
  const alpha = (await call('GET', '/api/donors')).body.find(item => item['الجهة'] === 'مؤسسة alpha الخيرية');
  assert.equal(view.funders[alpha.id].monitor.lastResult, 'success');
  assert.ok(view.funders[alpha.id].monitor.nextDueAt);
  const status = await monitor.getStatus();
  assert.equal(status.directory.total, 6);
  assert.deepEqual(status.directory.byTier, { health: 2, weekly: 4 });
  assert.equal(status.directory.everyWeek, true);
  assert.ok(!status.sources.some(source => source.id.startsWith('donor-') && tiered.some(item => item.id === source.id)), 'directory sites are summarised, not listed one by one');
});

test('/api/standing: one standing per funder, the four counts add up to every funder', async () => {
  await fetch(`${base}/api/directory/import`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('dir.xlsx') }, body: FILE });
  const r = await fetch(`${base}/api/standing`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(Object.keys(body.counts), ['apply', 'closed', 'contact', 'nosite']);
  // Verified funders are counted in counts; unverified ones apart, in unverifiedCounts. Together they cover every funder.
  assert.equal(Object.values(body.counts).reduce((a, b) => a + b, 0) + Object.values(body.unverifiedCounts).reduce((a, b) => a + b, 0), body.total);
  const dir = await (await fetch(`${base}/api/directory`)).json();
  assert.equal(body.total, Object.keys(dir.funders).length);
  for (const f of Object.values(dir.funders)) assert.ok(['apply', 'closed', 'contact', 'nosite'].includes(f.standing.key) && f.standing.reason && f.standing.next);
  const [firstId, first] = Object.entries(dir.funders)[0];
  const one = await (await fetch(`${base}/api/standing?id=${firstId}`)).json();
  assert.deepEqual(one.standing, first.standing);
  assert.equal((await fetch(`${base}/api/standing?id=999999`)).status, 404);
});


test('/api/document-kit answers with a summary even before any study is imported', async () => {
  const r = await fetch(`${base}/api/document-kit`);
  assert.equal(r.status, 200);
  const kit = await r.json();
  assert.ok(Array.isArray(kit.kinds) && Array.isArray(kit.funders));
  assert.equal(kit.summary.funders, kit.funders.length);
  for (const k of kit.kinds) assert.ok(k.count >= k.applyCount && k.register.label);
});
