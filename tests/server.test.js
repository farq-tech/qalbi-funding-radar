'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-server-'));
Object.assign(process.env, { DATA_DIR, ADMIN_PASSWORD: 'test-password-123', LOG_SILENT: '1', MONITOR_DISABLED: '1' });
delete process.env.DONORS_FILE;
// A legacy (schema v1) workspace to prove migration + safety backup.
fs.writeFileSync(path.join(DATA_DIR, 'qalbi-workspace.json'), JSON.stringify({ version: 1, tasks: [{ id: '11111111-1111-4111-8111-111111111111', title: 'قديمة', relatedId: 7, status: 'جديدة', notes: 'لا تُمسح' }], pushSubscriptions: [{ endpoint: 'https://push.example/x', keys: { p256dh: 'secret-key-material', auth: 'secret' } }] }));

const app = require('../server');
let base, cookie = '', server;

test.before(async () => {
  await app.migrateStoredWorkspace();
  server = app.createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server?.close());

async function call(method, url, body) {
  const response = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  return { status: response.status, body: payload, headers: response.headers };
}

test('open access: no login needed, the login page redirects home, cross-site writes still refused', async () => {
  assert.equal((await call('GET', '/api/workspace')).status, 200);
  assert.equal((await call('GET', '/api/auth/status')).body.authenticated, true);
  const login = await fetch(base + '/login.html', { redirect: 'manual' });
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), '/');
  const home = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(home.status, 200);
  const crossSite = await fetch(base + '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(crossSite.status, 403);
});

test('legacy workspace was migrated after a safety backup, data preserved', async () => {
  const backups = fs.readdirSync(path.join(DATA_DIR, 'backups'));
  assert.equal(backups.length, 1);
  const saved = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DATA_DIR, 'backups', backups[0]))));
  assert.equal(saved.workspace.tasks[0].relatedId, 7, 'backup holds the pre-migration data');
  const { body } = await call('GET', '/api/workspace');
  assert.equal(body.schemaVersion, 2);
  assert.equal(body.tasks[0].relatedId, '7');
  assert.equal(body.tasks[0].notes, 'لا تُمسح');
});

test('workspace response never exposes push subscription keys', async () => {
  const { body } = await call('GET', '/api/workspace');
  assert.equal(body.pushSubscriptions, undefined);
  assert.equal(body.pushSubscriptionCount, 1);
  assert.ok(!JSON.stringify(body).includes('secret-key-material'));
});

test('system starts without donors.json and donors can be added; duplicates rejected', async () => {
  assert.deepEqual((await call('GET', '/api/donors')).body, []);
  const created = await call('POST', '/api/donors', { 'الجهة': 'مؤسسة الاختبار الخيرية', 'رابط الموقع الرسمي': 'https://www.test-foundation.example/' });
  assert.equal(created.status, 201);
  assert.equal(created.body['آخر تحقق'], '');
  assert.equal(created.body['الموعد النهائي'], 'غير معلن');
  const dupName = await call('POST', '/api/donors', { 'الجهة': 'مؤسسه الاختبار الخيريه', 'رابط الموقع الرسمي': 'https://other.example' });
  assert.equal(dupName.status, 409);
  assert.equal(dupName.body.existingId, created.body.id);
  const dupSite = await call('POST', '/api/donors', { 'الجهة': 'اسم آخر', 'رابط الموقع الرسمي': 'http://test-foundation.example' });
  assert.equal(dupSite.status, 409);
  const bad = await call('POST', '/api/donors', { 'الجهة': 'بدون رابط' });
  assert.equal(bad.status, 400);
});

test('donor import is a dry run by default and skips duplicates', async () => {
  const records = [{ 'الجهة': 'جهة مستوردة', 'رابط الموقع الرسمي': 'https://imported.example' }, { 'الجهة': 'مؤسسة الاختبار الخيرية', 'رابط الموقع الرسمي': 'https://x.example' }, { 'الجهة': '' }];
  const preview = await call('POST', '/api/donors/import', { records });
  assert.equal(preview.body.dryRun, true);
  assert.equal(preview.body.wouldAdd, 1);
  assert.equal(preview.body.skipped.length, 2);
  assert.equal((await call('GET', '/api/donors')).body.length, 1, 'dry run wrote nothing');
  const done = await call('POST', '/api/donors/import', { records, confirm: true });
  assert.equal(done.body.added, 1);
  assert.ok(done.body.safetyBackup);
  assert.equal((await call('GET', '/api/donors')).body.length, 2);
});

let manualId;
test('manual opportunities: unverified window cannot be approved; canonical URL duplicates rejected', async () => {
  const unverified = await call('POST', '/api/manual-opportunities', { title: 'منحة اختبار', applicationMethod: 'بوابة الجهة', windowStatus: 'مفتوح' });
  assert.equal(unverified.status, 400);
  const created = await call('POST', '/api/manual-opportunities', { title: 'منحة اختبار', applicationMethod: 'بوابة الجهة', opportunityUrl: 'https://grants.example/call/5/', notes: 'ملاحظة مهمة' });
  assert.equal(created.status, 201);
  manualId = created.body.id;
  const dup = await call('POST', '/api/manual-opportunities', { title: 'عنوان مختلف', applicationMethod: 'x', opportunityUrl: 'http://www.grants.example/call/5?utm_campaign=y' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.existingId, manualId);
  // Partial update keeps unrelated fields.
  const unlinked = await call('PUT', `/api/manual-opportunities/${manualId}`, { title: 'منحة اختبار', status: 'قيد التجهيز', owner: 'سارة' });
  assert.equal(unlinked.status, 400, 'a request is linked to a case before it is prepared');
  const need = await call('POST', '/api/needs', { name: 'حالة الفرص المسجلة' });
  const updated = await call('PUT', `/api/manual-opportunities/${manualId}`, { title: 'منحة اختبار', status: 'قيد التجهيز', owner: 'سارة', needId: need.body.id });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.notes, 'ملاحظة مهمة');
  assert.equal(updated.body.opportunityUrl, 'https://grants.example/call/5/');
  assert.equal(updated.body.history[0].changes.status.to, 'قيد التجهيز');
});

test('tasks: status validated, partial updates keep notes, completion time tracked, duplicates reused', async () => {
  assert.equal((await call('POST', '/api/tasks', { title: 'x', status: 'منتهية' })).status, 400);
  const created = await call('POST', '/api/tasks', { title: 'جهّز الموازنة', relatedType: 'فرصة', relatedId: manualId, notes: 'تفاصيل' });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'جديدة');
  const again = await call('POST', '/api/tasks', { title: 'جهّز  الموازنة', relatedType: 'فرصة', relatedId: manualId });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, created.body.id);
  const done = await call('PUT', `/api/tasks/${created.body.id}`, { title: 'جهّز الموازنة', status: 'مكتملة' });
  assert.equal(done.body.notes, 'تفاصيل');
  assert.ok(done.body.completedAt);
  const reopened = await call('PUT', `/api/tasks/${created.body.id}`, { title: 'جهّز الموازنة', status: 'قيد العمل' });
  assert.equal(reopened.body.completedAt, '');
});

test('needs and documents reject duplicates; current amounts require evidence', async () => {
  assert.equal((await call('POST', '/api/needs', { name: 'عمليات القلب', requiredAmount: 1000 })).status, 400);
  const need = await call('POST', '/api/needs', { name: 'عمليات القلب' });
  assert.equal(need.status, 201);
  assert.equal((await call('POST', '/api/needs', { name: 'عمليات  القلب' })).status, 409);
  const doc = { category: 'مالية', displayName: 'القوائم المالية', periodLabel: '2025', status: 'جاهز', url: 'https://drive.example/f', expiresAt: '2030-01-01' };
  assert.equal((await call('POST', '/api/documents', doc)).status, 201);
  assert.equal((await call('POST', '/api/documents', doc)).status, 409);
  assert.equal((await call('POST', '/api/documents', { ...doc, periodLabel: '2026' })).status, 201);
  assert.equal((await call('POST', '/api/documents', { ...doc, displayName: 'تاريخ خاطئ', expiresAt: '2026-02-30' })).status, 400);
  await call('PUT', `/api/manual-opportunities/${manualId}`, { title: 'منحة اختبار', status: 'قيد التجهيز', needId: need.body.id, requirements: 'قوائم مالية معتمدة؛ محضر مجلس الإدارة' });
});

test('readiness report links project and documents without inventing values', async () => {
  const { status, body } = await call('GET', `/api/readiness/manual/${manualId}`);
  assert.equal(status, 200);
  assert.equal(body.window.state, 'needs-verification');
  assert.equal(body.amount.value, null);
  assert.equal(body.fit.linkedNeed.name, 'عمليات القلب');
  assert.equal(body.requirements[0].status, 'متوفرة');
  assert.equal(body.requirements[1].status, 'غير مسجلة');
  assert.equal((await call('GET', '/api/readiness/manual/00000000-0000-4000-8000-000000000000')).status, 404);
});

test('submission package and channel report are read-only and never claim to send', async () => {
  const pkg = await call('GET', `/api/submission-package/manual/${manualId}`);
  assert.equal(pkg.status, 200);
  assert.equal(pkg.body.readyToSubmit, false);
  assert.match(pkg.body.submittedBy, /لا يرسل/);
  assert.equal(pkg.body.fields[0].value, 'عمليات القلب');
  const channels = await call('GET', '/api/submission-channels');
  assert.equal(channels.status, 200);
  assert.ok(channels.body.rows.some(row => row.kind === 'manual' && row.id === manualId));
  assert.equal((await call('GET', '/api/submission-package/donor/99999')).status, 404);
});

test('email submission: only on a named order, only when verified, only once, nothing recorded on failure', async () => {
  const mailer = require('../lib/mailer');
  const need = (await call('GET', '/api/needs')).body.find(item => item.name === 'عمليات القلب');
  const opp = await call('POST', '/api/manual-opportunities', { title: 'منحة بالبريد', sourceName: 'جهة بريدية', applicationMethod: 'يرسل الطلب بالبريد', applicationUrl: 'mailto:grants@donor.example', sourceUrl: 'https://donor.example/call', windowStatus: 'مفتوح', windowVerifiedBy: 'سارة', needId: need.id });
  assert.equal(opp.status, 201);
  const url = `/api/submissions/manual/${opp.body.id}/email`;
  const good = { confirm: true, declaration: true, authorizedBy: 'المدير التنفيذي', subject: 'طلب دعم', body: 'نص الطلب المكتمل' };
  assert.equal((await call('POST', url, { ...good, authorizedBy: '' })).status, 400);
  assert.equal((await call('POST', url, { ...good, body: 'نص [يُستكمل قبل الإرسال: المدة]' })).status, 400);
  assert.equal((await call('POST', url, good)).status, 503, 'not configured -> nothing sent');
  const sent = [];
  mailer._setTransport({ sendMail: async message => { sent.push(message); return { messageId: '<m1@test>', accepted: [message.to] }; } });
  mailer._setTransport({ sendMail: async () => { throw new Error('smtp down'); } });
  const failed = await call('POST', url, good);
  assert.equal(failed.status, 502);
  assert.equal((await call('GET', '/api/submissions')).body.length, 0, 'failed send is not recorded');
  mailer._setTransport({ sendMail: async message => { sent.push(message); return { messageId: '<m1@test>', accepted: [message.to] }; } });
  const ok = await call('POST', url, { ...good, to: 'attacker@evil.example' });
  assert.equal(ok.status, 201);
  assert.equal(sent[0].to, 'grants@donor.example', 'recipient comes from the recorded channel, not the request');
  assert.equal(ok.body.authorizedBy, 'المدير التنفيذي');
  const after = (await call('GET', '/api/manual-opportunities')).body.find(item => item.id === opp.body.id);
  assert.equal(after.status, 'تم التقديم');
  assert.equal((await call('POST', url, good)).status, 409, 'never sent twice');
  assert.equal(sent.length, 1);
  // A window not verified by the team blocks sending.
  const unverified = await call('POST', '/api/manual-opportunities', { title: 'منحة غير متحقق منها', applicationMethod: 'بريد', applicationUrl: 'mailto:x@donor.example', needId: need.id });
  const blocked = await call('POST', `/api/submissions/manual/${unverified.body.id}/email`, good);
  assert.equal(blocked.status, 409);
  assert.ok(blocked.body.blockers.length > 0);
  mailer._setTransport(null);
});

test('integrity, activity, opportunities and monitor status endpoints respond', async () => {
  const integrity = await call('GET', '/api/integrity');
  assert.equal(integrity.status, 200);
  assert.ok(integrity.body.summary);
  const activity = await call('GET', '/api/activity?limit=5');
  assert.ok(activity.body.length > 0);
  assert.ok(activity.body.every(entry => !JSON.stringify(entry).includes('password')));
  assert.deepEqual((await call('GET', '/api/opportunities')).body, []);
  const status = await call('GET', '/api/monitor/status');
  assert.equal(status.status, 200);
  assert.ok(Array.isArray(status.body.sources));
  assert.ok('failedSourceCount' in status.body);
});

test('review item 35: 1,500 activity lines and a backup restore leave the full history in the append-only log', async () => {
  const ws = require('../lib/workspace');
  const { store } = require('../lib/store');
  const before = (await store().readEvents({ limit: 1 })).total;
  const backup = (await call('GET', '/api/backup')).body;
  for (let i = 0; i < 15; i++) {
    await app.mutateDb(db => { for (let j = 0; j < 100; j++) ws.addActivity(db, { type: 'task', id: `t-${i}-${j}`, action: 'update', summary: `سطر ${i * 100 + j}` }); });
  }
  assert.equal((await app.readDb()).activity.length, 1000, 'the workspace keeps only its window');
  assert.equal((await store().readEvents({ limit: 1 })).total, before + 1500);
  const restored = await call('POST', '/api/backups/import', { backup, confirm: true });
  assert.equal(restored.body.restored, true);
  const after = await store().readEvents({ limit: 2000 });
  assert.equal(after.total, before + 1501, 'nothing removed, one «restore» line added');
  assert.equal(after.events[0].action, 'restore');
  assert.ok(after.events.some(e => e.summary === 'سطر 0'), 'the oldest of the 1,500 is still there');
  const one = (await call('GET', '/api/activity?ref=t-3-7')).body;
  assert.equal(one.length, 1);
  assert.equal(one[0].summary, 'سطر 307');
  assert.equal((await call('GET', '/api/activity?type=backup')).body[0].action, 'restore');
  const ops = (await call('GET', '/api/operations')).body;
  assert.equal(ops.counts.activity, before + 1501);
  // Pending lines never land in the saved document.
  assert.ok(!fs.readFileSync(path.join(DATA_DIR, 'qalbi-workspace.json'), 'utf8').includes('pendingEvents'));
});

test('review item 36: «لا يناسبنا» needs a reason, is kept with it, and leaves the open count', async () => {
  const id = 'abcdef0123456789abcd';
  const url = `/api/opportunity-applications/${id}`;
  const base36 = { windowStatus: 'يحتاج تحقق', date: '', nextFollowup: '', teamDeadline: '' };
  // The reason is optional: dismissing without one is accepted.
  const noReason = await call('PUT', url, { ...base36, status: 'لا يناسبنا', dismissReason: ' ' });
  assert.equal(noReason.status, 200);
  assert.equal(noReason.body.dismissReason, '');
  const ok = await call('PUT', url, { ...base36, status: 'لا يناسبنا', dismissReason: 'خارج منطقة الرياض' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.dismissReason, 'خارج منطقة الرياض');
  const ws = (await call('GET', '/api/workspace')).body;
  assert.equal(ws.opportunityApplications[id].status, 'لا يناسبنا');
  const line = (await call('GET', `/api/activity?ref=${id}`)).body[0];
  assert.equal(line.action, 'dismiss');
  assert.match(line.summary, /خارج منطقة الرياض/);
  // Moving it back clears the reason; the history keeps both.
  const back = await call('PUT', url, { ...base36, status: 'يحتاج تحقق' });
  assert.equal(back.body.dismissReason, '');
  assert.ok(back.body.history.some(h => h.changes.dismissReason));
});

test('backup import previews first, restores after a safety backup', async () => {
  const backup = (await call('GET', '/api/backup')).body;
  const preview = await call('POST', '/api/backups/import', { backup });
  assert.equal(preview.body.dryRun, true);
  assert.equal(preview.body.counts.manualOpportunities, 3);
  await call('POST', '/api/needs', { name: 'سيختفي بعد الاستعادة' });
  const restored = await call('POST', '/api/backups/import', { backup, confirm: true });
  assert.equal(restored.body.restored, true);
  assert.ok(restored.body.safetyBackup);
  const needs = (await call('GET', '/api/needs')).body;
  assert.ok(!needs.some(item => item.name === 'سيختفي بعد الاستعادة'));
  assert.equal((await call('POST', '/api/backups/import', { backup: { version: 2 } , confirm: true })).status, 400);
});

test('a relevant new opportunity becomes one dated task; irrelevant ones do not', async () => {
  const relevant = { id: 'abcdefabcdefabcdef01', title: 'مؤسسة تعلن بدء استقبال طلبات المنح للفترة الثانية', excerpt: 'استقبال طلبات المنح لشركائها من الجهات الخيرية لدعم العمليات الجراحية', sourceUrl: 'https://rf.org.sa/news/' };
  const created = await app.createOpportunityTask(relevant);
  assert.ok(created && /^20\d\d-\d\d-\d\d$/.test(created.dueDate));
  assert.equal(await app.createOpportunityTask(relevant), null, 'no duplicate task');
  const award = { id: 'abcdefabcdefabcdef02', title: 'جائزة العاملين مع الشباب تفتح باب استقبال المشاركات', excerpt: 'فتح باب التقديم', sourceUrl: 'https://example.org/' };
  assert.equal(await app.createOpportunityTask(award), null);
});

test('profile facts, answers and impact are validated and saved', async () => {
  const profile = await call('GET', '/api/profile');
  assert.equal(profile.body.facts.licenceStatus, 'ساري');
  assert.ok(profile.body.answers.some(item => item.key === 'track-record' && item.status === 'مسودة'));
  assert.equal((await call('PUT', '/api/profile/facts', { governanceScore: '140' })).status, 400);
  assert.equal((await call('PUT', '/api/profile/facts', { governanceScore: '86', vatRegistered: 'نعم' })).body.facts.governanceScore, 86);
  const answer = await call('PUT', '/api/profile/answers/about', { text: 'جمعية قلبي…', approvedBy: 'المدير التنفيذي' });
  assert.equal(answer.body.status, 'معتمد');
  assert.equal((await call('POST', '/api/profile/impact', { label: 'قسطرة', value: '50' })).status, 400);
  assert.equal((await call('POST', '/api/profile/impact', { label: 'قسطرة', value: '50', unit: 'مستفيد', source: 'سجل الجمعية', checkedAt: '2026-12-07' })).status, 201);
});

test('review item 37: a backup carries the attached files, checks out, restores a lost file, and can go to a bucket', async () => {
  const http = require('node:http');
  const created = await call('POST', '/api/documents', { category: 'السجل التجاري', displayName: 'شهادة اختبار للنسخ', status: 'قيد التحديث' });
  const id = created.body.id;
  const up = await fetch(`${base}/api/documents/${id}/file`, { method: 'POST', headers: { cookie, 'x-file-name': encodeURIComponent('شهادة.pdf') }, body: '%PDF-1.4 backup test' });
  const stored = (await up.json()).file.stored;
  // A stand-in S3 bucket on this machine: keeps what is PUT, returns it on GET, checks the request is signed.
  const bucket = new Map();
  const s3 = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      if (!/^AWS4-HMAC-SHA256 Credential=test-key\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(req.headers.authorization || '')) { res.writeHead(403); return res.end(); }
      if (req.method === 'PUT') { bucket.set(req.url, Buffer.concat(chunks)); res.writeHead(200); return res.end(); }
      if (bucket.has(req.url)) { res.writeHead(200); return res.end(bucket.get(req.url)); }
      res.writeHead(404); res.end();
    });
  });
  await new Promise(r => s3.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`, BACKUP_S3_BUCKET: 'qalbi-test', BACKUP_S3_ACCESS_KEY_ID: 'test-key', BACKUP_S3_SECRET_ACCESS_KEY: 'test-secret' });
  try {
    const result = await app.createBackup({ force: true });
    const bytes = fs.readFileSync(path.join(DATA_DIR, 'backups', result.name));
    const check = app.verifyBackupBytes(bytes);
    assert.equal(check.ok, true);
    assert.ok(check.files >= 1);
    const offsite = require('../lib/offsite');
    await offsite.upload(result.name, bytes);
    assert.ok(bucket.has(`/qalbi-test/radar-backups/${result.name}`));
    const copy = await offsite.download(result.name);
    assert.equal(app.verifyBackupBytes(copy).ok, true, 'the copy in the bucket restores');
    // A damaged file inside a backup is caught.
    const parsed = JSON.parse(zlib.gunzipSync(bytes));
    parsed.files[stored].data = Buffer.from('changed').toString('base64');
    assert.deepEqual(app.verifyBackupBytes(zlib.gzipSync(JSON.stringify(parsed))).problems, [`file:${stored}`]);
    // The volume loses the file; restoring the backup brings it back.
    fs.unlinkSync(path.join(DATA_DIR, 'files', stored));
    const good = JSON.parse(zlib.gunzipSync(bytes));
    const restored = await call('POST', '/api/backups/import', { backup: good, confirm: true });
    assert.equal(restored.body.restored, true);
    assert.ok(restored.body.filesRestored >= 1);
    assert.equal(fs.readFileSync(path.join(DATA_DIR, 'files', stored), 'utf8'), '%PDF-1.4 backup test');
  } finally {
    for (const k of ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY']) delete process.env[k];
    s3.close();
  }
});

test('a document file is uploaded once, downloaded, and counts as the document link', async () => {
  const created = await call('POST', '/api/documents', { category: 'شهادة الآيبان', displayName: 'شهادة الآيبان', status: 'قيد التحديث' });
  assert.equal(created.status, 201);
  const id = created.body.id;
  const bad = await fetch(`${base}/api/documents/${id}/file`, { method: 'POST', headers: { cookie, 'x-file-name': encodeURIComponent('x.exe') }, body: 'MZ' });
  assert.equal(bad.status, 400);
  const up = await fetch(`${base}/api/documents/${id}/file`, { method: 'POST', headers: { cookie, 'x-file-name': encodeURIComponent('آيبان.pdf') }, body: '%PDF-1.4 test' });
  assert.equal(up.status, 200);
  const doc = await up.json();
  assert.equal(doc.file.name, 'آيبان.pdf');
  const down = await fetch(`${base}/api/documents/${id}/file`, { headers: { cookie } });
  assert.equal(down.headers.get('content-type'), 'application/pdf');
  assert.equal(await down.text(), '%PDF-1.4 test');
  // Ready without an external link, because the file is stored.
  const ready = await call('PUT', `/api/documents/${id}`, { category: 'شهادة الآيبان', displayName: 'شهادة الآيبان', status: 'جاهز' });
  assert.equal(ready.status, 200);
  assert.equal((await call('DELETE', `/api/documents/${id}`)).status, 200);
  assert.equal((await fetch(`${base}/api/documents/${id}/file`, { headers: { cookie } })).status, 404);
});

test('partners: platform amounts need a check date; proposal letter marks what is missing', async () => {
  assert.equal((await call('POST', '/api/partners', { name: 'منصة اختبار', kind: 'منصة تبرع', amountRaised: '5000' })).status, 400);
  const platform = await call('POST', '/api/partners', { name: 'منصة اختبار', kind: 'منصة تبرع', amountTarget: '20000', amountRaised: '5000', raisedCheckedAt: '2026-12-07', listingUrl: 'https://ehsan.sa/example' });
  assert.equal(platform.status, 201);
  assert.equal(platform.body.amountRaised, 5000);
  const company = await call('POST', '/api/partners', { name: 'شركة اختبار', kind: 'شركة (مسؤولية اجتماعية)', status: 'تواصلنا' });
  const letter = await call('GET', `/api/partners/${company.body.id}/proposal`);
  assert.equal(letter.status, 200);
  assert.match(letter.body.subject, /مقترح شراكة/);
  assert.ok(letter.body.missing.length > 0);
  assert.match(letter.body.body, /\[يُستكمل: /);
});

test('application outcomes are validated and summarised per funder', async () => {
  const donor = await call('POST', '/api/donors', { 'الجهة': 'مؤسسة النتائج', 'رابط الموقع الرسمي': 'https://outcomes.example/' });
  const id = donor.body.id;
  assert.equal((await call('PUT', `/api/applications/${id}`, { status: 'مقبول', date: '2026-11-01', approvedAmount: 'كثير' })).status, 400);
  const need = (await call('POST', '/api/needs', { name: 'حالة نتائج الطلبات' })).body;
  const proof = (await call('POST', '/api/documents', { category: 'مالية', displayName: 'إشعار تحويل مؤسسة النتائج', status: 'جاهز', url: 'https://drive.example/receipt' })).body;
  const fields = { status: 'مقبول', date: '2026-11-01', requestedAmount: '100000', approvedAmount: '80000', receivedAmount: '40000', decisionDate: '2026-12-01', needId: need.id };
  assert.equal((await call('PUT', `/api/applications/${id}`, fields)).status, 400, 'received money needs its date and proof');
  const saved = await call('PUT', `/api/applications/${id}`, { ...fields, receivedOn: '2026-12-05', receiptDocumentId: proof.id });
  assert.equal(saved.status, 200);
  const summary = (await call('GET', '/api/outcomes')).body;
  const row = summary.funders.find(item => item.funder === 'مؤسسة النتائج');
  assert.deepEqual([row.submitted, row.accepted, row.requested, row.approved, row.received, row.successRate], [1, 1, 100000, 80000, 40000, 100]);
  // A later status-only update keeps the recorded amounts.
  await call('PUT', `/api/applications/${id}`, { status: 'مقبول', date: '2026-11-01' });
  assert.equal((await call('GET', '/api/applications')).body[String(id)].approvedAmount, 80000);
});

test('review fixes: answers keep text, replaced files are kept, closed opportunities make no task', async () => {
  await call('PUT', '/api/profile/answers/vision', { text: 'رؤية قلبي', approvedBy: '' });
  const approved = await call('PUT', '/api/profile/answers/vision', { approvedBy: 'المدير التنفيذي' });
  assert.equal(approved.body.text, 'رؤية قلبي');
  assert.equal(approved.body.status, 'معتمد');

  const created = await call('POST', '/api/documents', { category: 'اللائحة الأساسية', displayName: 'اللائحة الأساسية', status: 'قيد التحديث' });
  const id = created.body.id;
  const upload = body => fetch(`${base}/api/documents/${id}/file`, { method: 'POST', headers: { cookie, 'x-file-name': 'a.pdf' }, body }).then(r => r.json());
  const first = await upload('%PDF one');
  const second = await upload('%PDF two');
  assert.notEqual(first.file.stored, second.file.stored);
  assert.ok(fs.existsSync(path.join(DATA_DIR, 'files', 'trash', first.file.stored)), 'replaced file kept in trash');
  await call('DELETE', `/api/documents/${id}`);
  assert.ok(fs.existsSync(path.join(DATA_DIR, 'files', 'trash', second.file.stored)), 'deleted document file kept in trash');

  const closed = { id: 'abcdefabcdefabcdef03', title: 'مؤسسة تعلن استقبال طلبات المنح', excerpt: 'استقبال طلبات المنح لدعم العمليات الجراحية', windowStatus: 'مغلق', sourceUrl: 'https://rf.org.sa/news/' };
  assert.equal(await app.createOpportunityTask(closed), null);
  const expired = { ...closed, id: 'abcdefabcdefabcdef04', windowStatus: 'يحتاج تحقق', deadline: '2025-01-01' };
  assert.equal(await app.createOpportunityTask(expired), null);
  assert.equal((await call('PUT', '/api/profile/facts', null)).status, 400);
});

test('JSON bodies whose Arabic characters are split across TCP chunks are decoded intact', async () => {
  const http = require('node:http');
  const title = 'مهمة اختبار تقسيم الحروف العربية';
  const payload = Buffer.from(JSON.stringify({ title }));
  const cut = payload.indexOf(Buffer.from('ه')) + 1; // inside the 2-byte character
  const { port } = server.address();
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/tasks', headers: { 'content-type': 'application/json', 'content-length': payload.length } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.write(payload.subarray(0, cut));
    setTimeout(() => req.end(payload.subarray(cut)), 30);
  });
  assert.equal(status, 201);
  const tasks = (await call('GET', '/api/tasks')).body;
  assert.ok(tasks.some(task => task.title === title), 'title stored without replacement characters');
});

test('restricted gifts: a need gift (with a new need in the same write), a purpose gift allocated only with confirmation, and a need with gifts cannot be deleted', async () => {
  const created = await call('POST', '/api/gifts', { amount: '١٠٬٠٠٠', receivedAt: '2026-12-01', restriction: 'احتياج', newNeed: { name: 'قسطرة طفل اختبار', category: 'القسطرة' } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.amount, 10000);
  const need = (await call('GET', '/api/needs')).body.find(n => n.id === created.body.needId);
  assert.equal(need.name, 'قسطرة طفل اختبار');
  // A failed gift must not leave a half-made need behind.
  const bad = await call('POST', '/api/gifts', { amount: '0', restriction: 'احتياج', newNeed: { name: 'لا يُحفظ' } });
  assert.equal(bad.status, 400);
  assert.ok(!(await call('GET', '/api/needs')).body.some(n => n.name === 'لا يُحفظ'));
  assert.equal((await call('DELETE', `/api/needs/${need.id}`)).status, 409);

  const purpose = await call('POST', '/api/gifts', { amount: 3000, receivedAt: '2026-12-02', restriction: 'فئة', purpose: 'الرواتب والتشغيل' });
  assert.equal(purpose.status, 201);
  assert.equal((await call('POST', `/api/gifts/${purpose.body.id}/allocations`, { needId: need.id, amount: 1000 })).status, 400);
  const alloc = await call('POST', `/api/gifts/${purpose.body.id}/allocations`, { needId: need.id, amount: 1000, purposeConfirmed: true });
  assert.equal(alloc.status, 201);
  assert.equal((await call('POST', `/api/gifts/${purpose.body.id}/allocations`, { needId: need.id, amount: 2500, purposeConfirmed: true })).status, 400);

  const { summary } = (await call('GET', '/api/gifts')).body;
  assert.equal(summary.byNeed[need.id].received, 11000);
  assert.equal(summary.totals.restrictedLeft, 2000);
  assert.equal(summary.purposes.find(p => p.purpose === 'الرواتب والتشغيل').left, 2000);

  assert.equal((await call('DELETE', `/api/gifts/${purpose.body.id}/allocations/${alloc.body.allocations[0].id}`)).status, 200);
  assert.equal((await call('GET', '/api/gifts')).body.summary.totals.restrictedLeft, 3000);
});

test('large JSON is gzipped when the browser accepts it; amounts are kept to halalas; deletions are recorded in the activity log', async () => {
  const http = require('node:http');
  for (let i = 0; i < 12; i++) await call('POST', '/api/tasks', { title: `مهمة ضغط ${i} ${'نص '.repeat(20)}`, dueDate: '2026-12-20' });
  const raw = await new Promise((resolve, reject) => http.get(`${base}/api/tasks`, { headers: { 'accept-encoding': 'gzip' } }, res => {
    const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
  }).on('error', reject));
  assert.equal(raw.headers['content-encoding'], 'gzip');
  assert.ok(Array.isArray(JSON.parse(zlib.gunzipSync(raw.body).toString('utf8'))));

  const need = await call('POST', '/api/needs', { name: 'احتياج تقريب المبالغ', requiredAmount: '١٢٬٣٤٥٫٦٧٨', costSource: 'عرض سعر', costSourceCheckedAt: '2026-12-01' });
  assert.equal(need.status, 201, JSON.stringify(need.body));
  assert.equal(need.body.requiredAmount, 12345.68);
  assert.equal((await call('POST', '/api/needs', { name: 'احتياج مبلغ غير صالح', requiredAmount: '12abc', costSource: 'x', costSourceCheckedAt: '2026-12-01' })).status, 400);
  assert.equal((await call('DELETE', `/api/needs/${need.body.id}`)).status, 200);
  const activity = (await call('GET', '/api/activity?limit=5')).body;
  assert.ok(activity.some(entry => entry.type === 'need' && entry.action === 'delete' && entry.id === need.body.id));
});

test('gifts: a received gift dated in the future is refused, and an allocated gift cannot be switched to a need restriction', async () => {
  const future = await call('POST', '/api/gifts', { amount: 100, status: 'مستلم', receivedAt: '2099-01-01' });
  assert.equal(future.status, 400);
  assert.match(future.body.error, /المستقبل/);
  const need = (await call('GET', '/api/needs')).body[0];
  const gift = await call('POST', '/api/gifts', { amount: 500, receivedAt: '2026-12-01' });
  assert.equal((await call('POST', `/api/gifts/${gift.body.id}/allocations`, { needId: need.id, amount: 200 })).status, 201);
  const moved = await call('PUT', `/api/gifts/${gift.body.id}`, { restriction: 'احتياج', needId: need.id });
  assert.equal(moved.status, 400);
  const kept = (await call('GET', '/api/gifts')).body.gifts.find(g => g.id === gift.body.id);
  assert.equal(kept.allocations.length, 1);
  assert.equal(kept.restriction, 'عام');
});

test('duplicate funders: suggested by name core, merged after a safety backup, hidden not deleted, links moved', async () => {
  const a = await call('POST', '/api/donors', { 'الجهة': 'مؤسسة دلتا الخيرية', 'رابط الموقع الرسمي': 'https://delta-one.example/' });
  const b = await call('POST', '/api/donors', { 'الجهة': 'وقف دلتا', 'رابط الموقع الرسمي': 'https://delta-two.example/' });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  const dups = (await call('GET', '/api/donors/duplicates')).body;
  const group = dups.groups.find(g => g.funders.some(f => f.id === a.body.id) && g.funders.some(f => f.id === b.body.id));
  assert.ok(group, 'the two records are suggested as one funder');
  await call('PUT', `/api/donors/${b.body.id}/fit`, { level: 'high', by: 'سارة' });
  assert.equal((await call('POST', '/api/donors/merge', { keep: a.body.id, merge: a.body.id, by: 'سارة' })).status, 400);
  assert.equal((await call('POST', '/api/donors/merge', { keep: a.body.id, merge: b.body.id })).status, 400, 'who decided is required');
  const merged = await call('POST', '/api/donors/merge', { keep: a.body.id, merge: b.body.id, by: 'سارة' });
  assert.equal(merged.status, 200); assert.ok(merged.body.safetyBackup); assert.equal(merged.body.fit, true);
  const donors = (await call('GET', '/api/donors')).body;
  assert.ok(donors.some(d => d.id === a.body.id)); assert.ok(!donors.some(d => d.id === b.body.id), 'the merged record is hidden');
  assert.equal((await call('GET', '/api/directory')).body.funders[a.body.id].fit.review.level, 'high', 'the fit decision moved over');
  assert.equal((await call('POST', '/api/donors/merge', { keep: a.body.id, merge: b.body.id, by: 'سارة' })).status, 404, 'cannot merge twice');
  const stored = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'qalbi-workspace.json'), 'utf8'));
  assert.equal(stored.donorUpdates[String(b.body.id)].mergedInto, a.body.id, 'the record itself is kept');
  const ws = (await call('GET', '/api/workspace')).body;
  for (const key of ['customDonors', 'donorUpdates', 'funderDirectory']) assert.equal(ws[key], undefined, `${key} is not sent again with every page`);
});

test('built files: brotli when the browser accepts it, gzip otherwise; React in its own long-cached file', async () => {
  const dist = path.join(__dirname, '..', 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) return;
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const asset = (html.match(/src="(\/assets\/index-[^"]+\.js)"/) || [])[1];
  assert.ok(asset, 'the page loads the main bundle');
  assert.match(html, /modulepreload[^>]+\/assets\/react-/, 'React is a separate preloaded file');
  const http = require('node:http');
  const get = enc => new Promise((resolve, reject) => { const req = http.get({ host: '127.0.0.1', port: server.address().port, path: asset, headers: { 'accept-encoding': enc } }, res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) })); }); req.on('error', reject); });
  const br = await get('gzip, deflate, br');
  assert.equal(br.headers['content-encoding'], 'br'); assert.match(br.headers['cache-control'], /immutable/);
  const raw = zlib.brotliDecompressSync(br.body);
  const gz = await get('gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.ok(zlib.gunzipSync(gz.body).equals(raw), 'both encodings carry the same file');
  assert.ok(br.body.length < gz.body.length);
});

test('page timing: numbers and page/API names only are logged; anything else is dropped', async () => {
  const lines = [], log = console.log;
  process.env.LOG_SILENT = '';
  console.log = line => lines.push(String(line));
  try {
    const r = await call('POST', '/api/timing', { page: 'home', ttfb: 120.4, dom: 800, ready: 2400, apis: [{ path: '/api/donors?q=سر', ms: 1900 }, { path: '/api/focus', ms: 300 }, { path: 'https://x.example/', ms: 5 }], secret: 'لا يُسجل', mobile: true });
    assert.equal(r.status, 204);
    await call('GET', '/api/focus');
  } finally { console.log = log; process.env.LOG_SILENT = '1'; }
  const timing = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).find(l => l?.event === 'page_timing');
  assert.deepEqual({ page: timing.page, ttfb: timing.ttfb, ready: timing.ready, slowestApi: timing.slowestApi, apis: timing.apis, mobile: timing.mobile }, { page: 'home', ttfb: 120, ready: 2400, slowestApi: { path: '/api/donors', ms: 1900 }, apis: 2, mobile: true });
  assert.ok(!lines.join('\n').includes('لا يُسجل') && !lines.join('\n').includes('سر'), 'no content or query is logged');
  assert.ok(lines.some(l => l.includes('"api_read"') && l.includes('/api/focus')), 'reads are timed');
});

test('review item 12: saving a form opened before someone else saved is refused, never overwrites their change', async () => {
  const created = await call('POST', '/api/tasks', { title: 'مهمة اختبار التزامن' });
  assert.equal(created.status, 201);
  const opened = created.body.updatedAt;
  await new Promise(r => setTimeout(r, 5));
  const first = await call('PUT', `/api/tasks/${created.body.id}`, { title: 'مهمة اختبار التزامن', owner: 'أ', baseUpdatedAt: opened });
  assert.equal(first.status, 200);
  const second = await call('PUT', `/api/tasks/${created.body.id}`, { title: 'مهمة اختبار التزامن', owner: 'ب', baseUpdatedAt: opened });
  assert.equal(second.status, 409);
  assert.match(second.body.error, /شخص آخر/);
  const task = (await call('GET', '/api/workspace')).body.tasks.find(t => t.id === created.body.id);
  assert.equal(task.owner, 'أ');
  // A caller that sends no baseUpdatedAt (older screens, scripts) keeps working as before.
  assert.equal((await call('PUT', `/api/tasks/${created.body.id}`, { title: 'مهمة اختبار التزامن', owner: 'ج' })).status, 200);
});
