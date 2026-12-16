'use strict';
// The radar side of the Qalbi ⇄ Radar link, against a fake Qalbi server on a random port.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-link-'));
Object.assign(process.env, { DATA_DIR, ADMIN_PASSWORD: 'fallback-password-123', LOG_SILENT: '1', MONITOR_DISABLED: '1', SEED_DISABLED: '1' });
delete process.env.QALBI_RADAR_SECRET;
delete process.env.QALBI_URL;
delete process.env.DONORS_FILE;

const link = require('../lib/qalbi-link');
const app = require('../server');

const SECRET = crypto.randomBytes(32).toString('base64url');

// ---------- fake Qalbi ----------
const fake = {
  calls: [], cases: [], grants: {}, failNext: 0, authFailures: 0,
  reset() { this.calls = []; },
  count(method, prefix) { return this.calls.filter(c => c.method === method && c.path.startsWith(prefix)).length; },
};
function caseItem(code, extra = {}) {
  return { code, title: `حالة ${code}`, category: 'surgery', category_label: 'جراحة القلب', group: 'children', group_label: 'الأطفال', goal_halalas: 5_000_000, raised_halalas: 1_000_000, remaining_halalas: 4_000_000, approved_grants_halalas: 0, pending_grants_halalas: 0, stage: 'raising', stage_label: 'قيد الجمع', urgent: false, deadline: '2027-01-31', url: `https://qalbi.example/cases/${code}`, ...extra };
}
const fakeServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  const url = new URL(req.url, 'http://x');
  fake.calls.push({ method: req.method, path: url.pathname + url.search, body: raw ? JSON.parse(raw) : null, auth: req.headers.authorization });
  const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${SECRET}`) { fake.authFailures++; return reply(401, { error: 'unauthorized' }); }
  if (req.method === 'GET' && url.pathname === '/api/radar/cases') return reply(200, { generated_at: new Date().toISOString(), cases: fake.cases });
  const m = url.pathname.match(/^\/api\/radar\/grants\/([A-Za-z0-9_-]{1,80})$/);
  if (m && req.method === 'PUT') {
    if (fake.failNext > 0) { fake.failNext--; return reply(503, { error: 'unavailable' }); }
    if (fake.forceNext) { const [status, body] = fake.forceNext; fake.forceNext = null; return reply(status, body); }
    const body = JSON.parse(raw), existing = fake.grants[m[1]];
    if (!fake.cases.some(c => c.code === body.case_code)) return reply(422, { error: 'case_not_found' });
    if (existing && ['approved', 'rejected'].includes(existing.status)) {
      return JSON.stringify(existing.body) === JSON.stringify(body) ? reply(200, { radar_id: m[1], status: existing.status }) : reply(409, { error: 'decided', status: existing.status });
    }
    fake.grants[m[1]] = { status: 'pending', body };
    return reply(existing ? 200 : 201, { radar_id: m[1], status: 'pending' });
  }
  if (m && req.method === 'DELETE') {
    const existing = fake.grants[m[1]];
    if (!existing) return reply(404, { error: 'not_found' });
    if (existing.status === 'approved') return reply(409, { error: 'decided', status: 'approved' });
    existing.status = 'withdrawn';
    return reply(200, { radar_id: m[1], status: 'withdrawn' });
  }
  if (req.method === 'GET' && url.pathname === '/api/radar/grants') {
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    return reply(200, { grants: ids.filter(id => fake.grants[id]).map(id => ({ radar_id: id, status: fake.grants[id].status, case_code: fake.grants[id].body.case_code, amount_halalas: fake.grants[id].body.amount_halalas, decided_at: fake.grants[id].decidedAt || null, decided_by_name: fake.grants[id].decidedBy || null })) });
  }
  reply(404, { error: 'not_found' });
});

let base, qalbiUrl, server, cookie = '';
test.before(async () => {
  await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
  qalbiUrl = `http://127.0.0.1:${fakeServer.address().port}`;
  server = app.createAppServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server?.close(); fakeServer.close(); });

function linkOn() { Object.assign(process.env, { QALBI_RADAR_SECRET: SECRET, QALBI_URL: qalbiUrl }); }
function linkOff() { delete process.env.QALBI_RADAR_SECRET; delete process.env.QALBI_URL; }
async function call(method, url, body, { withCookie = true } = {}) {
  const response = await fetch(base + url, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(withCookie && cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  return { status: response.status, body: payload, headers: response.headers };
}
function token(claims = {}, secret = SECRET) {
  return link.signSsoToken({ sub: 'staff-7', name: 'سارة المالكي', role: 'admin', exp: Math.floor(Date.now() / 1000) + 60, nonce: crypto.randomBytes(16).toString('base64url'), ...claims }, secret);
}
const needByCode = async code => (await app.readDb()).needs.find(n => n.qalbi?.code === code);
const grantsView = async () => (await call('GET', '/api/qalbi')).body.grants;

// ---------- off ----------

test('off: open access exactly as today, no /sso, no calls to Qalbi', async () => {
  linkOff();
  fake.reset();
  const status = await call('GET', '/api/auth/status');
  assert.deepEqual(status.body, { authenticated: true, configured: true, open: true });
  assert.equal((await call('GET', '/api/workspace')).status, 200);
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 200);
  assert.equal((await fetch(base + '/login.html', { redirect: 'manual' })).headers.get('location'), '/');
  assert.equal((await fetch(base + `/sso?t=${token()}`, { redirect: 'manual' })).status, 404);
  assert.deepEqual((await call('GET', '/api/qalbi')).body, { on: false });
  assert.equal((await call('POST', '/api/qalbi/refresh')).status, 404);
  const need = await call('POST', '/api/needs', { name: 'احتياج فريق عادي' });
  const gift = await call('POST', '/api/gifts', { amount: '500', status: 'مستلم', receivedAt: '2025-03-01', restriction: 'عام', donorName: 'متبرع' });
  assert.equal((await call('POST', `/api/gifts/${gift.body.id}/allocations`, { needId: need.body.id, amount: '100' })).status, 201);
  await app.qalbiSync.idle();
  assert.equal(fake.calls.length, 0, 'nothing is sent while the link is off');
  assert.equal((await app.readDb()).qalbiGrants, undefined, 'no link data is written while off');
});

// ---------- on: access ----------

test('on: pages redirect to the Qalbi admin panel, API is 401, /sso, health and PWA files stay open', async () => {
  linkOn();
  const page = await fetch(base + '/needs.html?x=1', { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), `${qalbiUrl}/admin/radar?next=${encodeURIComponent('/needs.html?x=1')}`);
  const home = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(home.headers.get('location'), `${qalbiUrl}/admin/radar`);
  const apiCall = await call('GET', '/api/workspace', undefined, { withCookie: false });
  assert.equal(apiCall.status, 401);
  assert.equal(apiCall.body.loginUrl, `${qalbiUrl}/admin/radar`);
  assert.equal((await call('POST', '/api/tasks', {}, { withCookie: false })).status, 401);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  for (const file of ['/manifest.webmanifest', '/sw.js', '/apple-touch-icon.png']) assert.notEqual((await fetch(base + file, { redirect: 'manual' })).status, 302, file);
  assert.equal((await fetch(base + '/login.html', { redirect: 'manual' })).status, 200, 'the fallback sign-in page is served');
  const status = await call('GET', '/api/auth/status', undefined, { withCookie: false });
  assert.equal(status.body.authenticated, false);
  assert.equal(status.body.open, false);
  assert.equal(status.body.passwordLogin, false, 'one admin account: the Qalbi login');
  assert.equal((await fetch(base + '/sso', { redirect: 'manual' })).status, 403);
});

test('SSO: valid token opens a session; expired, bad HMAC, replayed and malformed tokens are refused', async () => {
  linkOn();
  const good = token();
  const ok = await fetch(base + `/sso?t=${good}&next=${encodeURIComponent('/needs.html#qalbi-cases')}`, { redirect: 'manual' });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/needs.html#qalbi-cases');
  const setCookie = ok.headers.get('set-cookie');
  assert.match(setCookie, /^qalbi_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  cookie = setCookie.split(';')[0];
  const status = await call('GET', '/api/auth/status');
  assert.equal(status.body.authenticated, true);
  assert.equal(status.body.name, 'سارة المالكي');
  assert.equal(status.body.via, 'qalbi');
  assert.equal((await call('GET', '/api/workspace')).status, 200);
  assert.equal((await fetch(base + '/needs.html', { redirect: 'manual', headers: { cookie } })).status, 200);

  const replay = await fetch(base + `/sso?t=${good}`, { redirect: 'manual' });
  assert.equal(replay.status, 403, 'a nonce is single-use');
  assert.match(await replay.text(), /استُخدم رابط الدخول/);
  const expired = await fetch(base + `/sso?t=${token({ exp: Math.floor(Date.now() / 1000) - 120 })}`, { redirect: 'manual' });
  assert.equal(expired.status, 403);
  assert.match(await expired.text(), new RegExp(`${qalbiUrl}/admin/radar`));
  assert.equal((await fetch(base + `/sso?t=${token({}, 'another-secret-of-enough-length-000')}`, { redirect: 'manual' })).status, 403);
  const [head] = token().split('.');
  assert.equal((await fetch(base + `/sso?t=${head}.${'A'.repeat(43)}`, { redirect: 'manual' })).status, 403);
  assert.equal((await fetch(base + '/sso?t=not-a-token', { redirect: 'manual' })).status, 403);
  // Within the 30 s skew an exp just passed is still accepted; an unsafe next falls back to '/'.
  const skew = await fetch(base + `/sso?t=${token({ exp: Math.floor(Date.now() / 1000) - 10 })}&next=//evil.example/x`, { redirect: 'manual' });
  assert.equal(skew.status, 302);
  assert.equal(skew.headers.get('location'), '/');
});

test('SSO verification unit: lifetime cap, missing fields, nonce store', () => {
  const nonces = link.createNonceStore();
  const now = Date.now();
  assert.equal(link.verifySsoToken(token({ exp: Math.floor(now / 1000) + 3600 }), SECRET, nonces, now).reason, 'lifetime');
  assert.equal(link.verifySsoToken(token({ sub: '' }), SECRET, nonces, now).reason, 'malformed');
  assert.equal(link.verifySsoToken(token({ nonce: 'short' }), SECRET, nonces, now).reason, 'malformed');
  const t = token();
  assert.equal(link.verifySsoToken(t, SECRET, nonces, now).ok, true);
  assert.equal(link.verifySsoToken(t, SECRET, nonces, now).reason, 'replay');
  assert.equal(link.safeNext('https://evil.example'), '/');
  assert.equal(link.safeNext('/\\evil.example'), '/');
  assert.equal(link.safeNext('/gifts.html?q=1'), '/gifts.html?q=1');
});

test('one admin account: with the link on, the radar password is refused and Qalbi is the way in', async () => {
  linkOn();
  const login = await call('POST', '/api/auth/login', { password: 'fallback-password-123' }, { withCookie: false });
  assert.equal(login.status, 403);
  assert.equal(login.body.loginUrl, `${qalbiUrl}/admin/radar`);
  assert.equal(login.headers.get('set-cookie'), null);
});

// ---------- cases → needs ----------

test('cases pull creates needs, updates them without overwriting team fields, reflects stage changes, never deletes', async () => {
  linkOn();
  fake.reset();
  fake.cases = [caseItem('QC-101'), caseItem('QC-102', { urgent: true }), { code: '', title: 'بلا رمز' }];
  const first = await call('POST', '/api/qalbi/refresh');
  assert.equal(first.status, 200);
  assert.equal(first.body.lastError, '');
  assert.ok(fake.calls.every(c => c.auth === `Bearer ${SECRET}`));
  let need = await needByCode('QC-101');
  assert.equal(need.name, 'حالة QC-101');
  assert.equal(need.requiredAmount, 50000);
  assert.equal(need.availableAmount, 10000);
  assert.equal(need.qalbi.remaining, 40000);
  assert.equal(need.qalbi.state, 'active');
  assert.equal(need.qalbi.url, 'https://qalbi.example/cases/QC-101');
  assert.equal((await app.readDb()).needs.filter(n => n.qalbi).length, 2, 'a case without a code is skipped');

  // The team writes its own fields and tries to change a Qalbi field: only the team field changes.
  const put = await call('PUT', `/api/needs/${need.id}`, { name: 'اسم آخر', requiredAmount: '1', notes: 'نتابع مع مستشفى الملك فهد', projectOwner: 'نورة' });
  assert.equal(put.status, 200);
  assert.equal(put.body.name, 'حالة QC-101');
  assert.equal(put.body.requiredAmount, 50000);
  assert.equal(put.body.notes, 'نتابع مع مستشفى الملك فهد');

  fake.cases = [caseItem('QC-101', { raised_halalas: 5_000_000, remaining_halalas: 0, stage: 'funded', stage_label: 'اكتمل التمويل' }), caseItem('QC-102', { stage: 'completed', stage_label: 'تمت العملية' })];
  await call('POST', '/api/qalbi/refresh');
  need = await needByCode('QC-101');
  assert.equal(need.qalbi.state, 'funded');
  assert.equal(need.qalbi.stageLabel, 'اكتمل التمويل');
  assert.equal(need.availableAmount, 50000);
  assert.equal(need.notes, 'نتابع مع مستشفى الملك فهد', 'team notes survive a refresh');
  assert.equal(need.projectOwner, 'نورة');
  assert.equal((await needByCode('QC-102')).qalbi.state, 'closed');
  const activity = (await app.readDb()).activity.filter(a => a.action === 'qalbi-stage');
  assert.equal(activity.length, 2);
  // Review item 38: the amount that moved is named, with before and after.
  const moved = (await app.readDb()).activity.filter(a => a.action === 'qalbi-update' && a.id === need.id);
  assert.equal(moved.length, 1);
  assert.match(moved[0].summary, /المجموع \(.+ ← 50,000\)/);

  fake.cases = [caseItem('QC-101', { stage: 'funded' }), caseItem('QC-103')];
  await call('POST', '/api/qalbi/refresh');
  const gone = await needByCode('QC-102');
  assert.ok(gone, 'a case missing from the feed is kept');
  assert.equal(gone.qalbi.missing, true);
  assert.equal((await call('DELETE', `/api/needs/${gone.id}`)).status, 409, 'a case need is not deleted by hand');
  fake.cases = [caseItem('QC-101'), caseItem('QC-102'), caseItem('QC-103')];
  await call('POST', '/api/qalbi/refresh');
  assert.equal((await needByCode('QC-102')).qalbi.missing, false);
});

test('a team need with the same title keeps its own name; the case gets its code beside the title', () => {
  const db = { needs: [{ id: 'x', name: 'حالة QC-900' }] };
  link.applyCases(db, { cases: [caseItem('QC-900')] });
  assert.equal(db.needs.find(n => n.qalbi).name, 'حالة QC-900 (QC-900)');
  assert.equal(db.needs.find(n => n.id === 'x').name, 'حالة QC-900');
  assert.throws(() => link.applyCases(db, { nope: true }));
});

// ---------- grants ----------

async function newGift(extra = {}) {
  const r = await call('POST', '/api/gifts', { amount: '10000', status: 'مستلم', receivedAt: '2025-06-01', restriction: 'عام', donorName: 'مؤسسة الخير', reference: 'TR-1', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test('grants: PUT on allocation to a case, DELETE when removed while pending, status for display', async () => {
  linkOn();
  fake.reset();
  const need = await needByCode('QC-103');
  const gift = await newGift();
  const allocated = await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '2500' });
  assert.equal(allocated.status, 201);
  const allocation = allocated.body.allocations.at(-1);
  await app.qalbiSync.idle();
  const puts = fake.calls.filter(c => c.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].path, `/api/radar/grants/a-${allocation.id}`);
  assert.deepEqual(puts[0].body, { case_code: 'QC-103', amount_halalas: 250000, funder_name: 'مؤسسة الخير', received_on: '2025-06-01', note: 'تخصيص من تبرع مسجل في مرصد قلبي · مرجع TR-1' });
  let view = (await grantsView()).find(g => g.radar_id === `a-${allocation.id}`);
  assert.equal(view.label, 'بانتظار اعتماد قلبي');
  assert.equal(view.amount, 2500);
  assert.equal(view.needId, need.id);

  // A second flush does not send the same body again.
  await app.qalbiSync.flush({ force: true });
  assert.equal(fake.count('PUT', '/api/radar/grants/'), 1);

  // Removed while pending: withdrawn in Qalbi and gone from the outbox.
  assert.equal((await call('DELETE', `/api/gifts/${gift.id}/allocations/${allocation.id}`)).status, 200);
  await app.qalbiSync.idle();
  assert.equal(fake.count('DELETE', `/api/radar/grants/a-${allocation.id}`), 1);
  assert.equal(fake.grants[`a-${allocation.id}`].status, 'withdrawn');
  assert.equal((await grantsView()).some(g => g.radar_id === `a-${allocation.id}`), false);

  // Allocations to ordinary needs are never sent.
  const teamNeed = (await app.readDb()).needs.find(n => !n.qalbi);
  fake.reset();
  await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: teamNeed.id, amount: '100' });
  await app.qalbiSync.idle();
  assert.equal(fake.calls.length, 0);
});

test('pledges are never sent; a whole-gift restriction is sent once it is received', async () => {
  linkOn();
  fake.reset();
  const need = await needByCode('QC-101');
  const pledge = await newGift({ status: 'متعهد به', receivedAt: '', restriction: 'احتياج', needId: need.id, amount: '3000' });
  await app.qalbiSync.idle();
  await app.qalbiSync.flush({ force: true });
  assert.equal(fake.count('PUT', '/api/radar/grants/'), 0, 'a pledge is not sent');
  assert.equal((await grantsView()).some(g => g.giftId === pledge.id), false);
  const received = await call('PUT', `/api/gifts/${pledge.id}`, { ...pledge, status: 'مستلم', receivedAt: '2025-07-01' });
  assert.equal(received.status, 200);
  await app.qalbiSync.idle();
  const put = fake.calls.find(c => c.method === 'PUT');
  assert.equal(put.path, `/api/radar/grants/g-${pledge.id}`);
  assert.equal(put.body.amount_halalas, 300000);
});

test('an approved grant cannot be changed or removed from the radar; decisions are read back', async () => {
  linkOn();
  fake.reset();
  const need = await needByCode('QC-101');
  const gift = await newGift({ donorName: 'شركة الأمل', reference: '' });
  const allocation = (await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '4000' })).body.allocations.at(-1);
  await app.qalbiSync.idle();
  const id = `a-${allocation.id}`;
  Object.assign(fake.grants[id], { status: 'approved', decidedAt: '2026-12-01T10:00:00Z', decidedBy: 'مدير قلبي' });
  await call('POST', '/api/qalbi/refresh');
  const view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.label, 'معتمدة في قلبي');
  assert.equal(view.decidedByName, 'مدير قلبي');
  const removal = await call('DELETE', `/api/gifts/${gift.id}/allocations/${allocation.id}`);
  assert.equal(removal.status, 409);
  assert.match(removal.body.error, /اعتمدت قلبي/);
  assert.equal((await call('PUT', `/api/gifts/${gift.id}`, { ...gift, donorName: 'اسم جديد' })).status, 409);
  assert.equal((await call('DELETE', `/api/gifts/${gift.id}`)).status, 409);
  assert.ok((await app.readDb()).gifts.find(g => g.id === gift.id).allocations.some(a => a.id === allocation.id), 'nothing was changed');
  assert.equal(fake.count('DELETE', '/api/radar/grants/'), 0);
});

test('409 from Qalbi (already decided) is shown and never retried blindly', async () => {
  linkOn();
  fake.reset();
  const need = await needByCode('QC-103');
  const gift = await newGift({ donorName: 'جمعية البر' });
  const allocation = (await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '700' })).body.allocations.at(-1);
  await app.qalbiSync.idle();
  const id = `a-${allocation.id}`;
  Object.assign(fake.grants[id], { status: 'rejected', decidedAt: '2026-12-02T09:00:00Z', decidedBy: 'مدير قلبي' });
  await call('POST', '/api/qalbi/refresh');
  assert.equal((await grantsView()).find(g => g.radar_id === id).label, 'مرفوضة');
  // An edit after the decision reaches Qalbi as a different body: 409.
  assert.equal((await call('PUT', `/api/gifts/${gift.id}`, { ...gift, donorName: 'جمعية البر الخيرية' })).status, 200);
  await app.qalbiSync.idle();
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 2);
  const view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.sync, 'conflict');
  assert.equal(view.label, 'مرفوضة');
  assert.match(view.error, /قرار قلبي قائم/);
  assert.equal(view.retryable, false);
  await app.qalbiSync.flush({ force: true });
  await call('POST', '/api/qalbi/refresh');
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 2, 'not retried');
  assert.equal((await call('POST', `/api/qalbi/grants/${id}/retry`)).status, 409, 'a decided grant is not offered for retry');
  // A rejected grant may still be removed in the radar; nothing is sent for it.
  assert.equal((await call('DELETE', `/api/gifts/${gift.id}/allocations/${allocation.id}`)).status, 200);
  await app.qalbiSync.idle();
  assert.equal(fake.count('DELETE', `/api/radar/grants/${id}`), 0);
});

test('failures are queued and retried with backoff, visible in the status, and nothing is lost', async () => {
  linkOn();
  fake.reset();
  fake.failNext = 2;
  const need = await needByCode('QC-103');
  const gift = await newGift({ donorName: 'مانح' });
  const allocation = (await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '900' })).body.allocations.at(-1);
  await app.qalbiSync.idle();
  const id = `a-${allocation.id}`;
  let view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.sync, 'failed');
  assert.equal(view.label, 'لم تُرسل بعد');
  assert.ok(Date.parse(view.nextAttemptAt) > Date.now(), 'next attempt is in the future');
  assert.equal((await call('GET', '/api/qalbi')).body.queue.failed, 1);
  await app.qalbiSync.flush();
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 1, 'not retried before its time');
  const first = Date.parse(view.nextAttemptAt);
  await app.qalbiSync.flush({ now: () => new Date(first + 1000) });
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 2);
  const db = await app.readDb();
  assert.equal(db.qalbiGrants[id].attempts, 2);
  assert.ok(link.backoff(2) > link.backoff(1));
  const retried = await call('POST', `/api/qalbi/grants/${id}/retry`);
  assert.equal(retried.status, 200);
  view = retried.body.grants.find(g => g.radar_id === id);
  assert.equal(view.label, 'بانتظار اعتماد قلبي');
  assert.equal(fake.grants[id].body.amount_halalas, 90000);
});

test('a case Qalbi no longer accepts (422) is shown and waits for a deliberate retry', async () => {
  linkOn();
  const db = await app.readDb();
  const need = db.needs.find(n => n.qalbi?.code === 'QC-102');
  fake.cases = fake.cases.filter(c => c.code !== 'QC-102');
  fake.reset();
  const gift = await newGift({ donorName: 'مانح ٢' });
  const allocation = (await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '50' })).body.allocations.at(-1);
  await app.qalbiSync.idle();
  const view = (await grantsView()).find(g => g.radar_id === `a-${allocation.id}`);
  assert.equal(view.sync, 'blocked');
  assert.match(view.error, /غير منشورة/);
  assert.equal(view.retryable, true);
  await app.qalbiSync.flush({ force: true });
  assert.equal(fake.count('PUT', '/api/radar/grants/'), 1);
});

test('link is off with a secret shorter than 32 characters, or a non-https remote URL', () => {
  assert.equal(link.config({ QALBI_RADAR_SECRET: 'x'.repeat(31), QALBI_URL: 'https://qalbi.example' }).on, false);
  assert.equal(link.config({ QALBI_RADAR_SECRET: 'x'.repeat(32), QALBI_URL: 'https://qalbi.example/' }).url, 'https://qalbi.example');
  assert.equal(link.config({ QALBI_RADAR_SECRET: 'x'.repeat(32), QALBI_URL: 'http://qalbi.example' }).on, false);
  assert.equal(link.config({ QALBI_RADAR_SECRET: 'x'.repeat(32), QALBI_URL: 'not a url' }).on, false);
});

test('400 and 413 are permanent (shown, not retried); a grant withdrawn in Qalbi but still allocated is reopened', async () => {
  linkOn();
  fake.reset();
  const need = await needByCode('QC-103');
  fake.forceNext = [400, { error: 'bad_request' }];
  const gift = await newGift({ donorName: 'مانح ٣' });
  const allocation = (await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '60' })).body.allocations.at(-1);
  await app.qalbiSync.idle();
  const id = `a-${allocation.id}`;
  let view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.sync, 'blocked');
  assert.equal(view.label, 'لم تقبلها قلبي');
  await app.qalbiSync.flush({ force: true });
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 1, 'not retried on its own');
  const retried = await call('POST', `/api/qalbi/grants/${id}/retry`);
  assert.equal(retried.body.grants.find(g => g.radar_id === id).label, 'بانتظار اعتماد قلبي');
  fake.grants[id].status = 'withdrawn';
  await call('POST', '/api/qalbi/refresh');
  assert.equal(fake.count('PUT', `/api/radar/grants/${id}`), 3, 'reopened with a PUT');
  assert.equal(fake.grants[id].status, 'pending');
  fake.forceNext = [413, { error: 'too_large' }];
  await call('PUT', `/api/gifts/${gift.id}`, { ...gift, donorName: 'مانح ٣ المعدل' });
  await app.qalbiSync.idle();
  view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.sync, 'blocked');
  assert.match(view.error, /أكبر من المسموح/);
});

test('the secret and grant data stay on the server: not in client responses, not in logs', async () => {
  linkOn();
  const status = await call('GET', '/api/qalbi');
  assert.ok(!JSON.stringify(status.body).includes(SECRET));
  const ws = (await call('GET', '/api/workspace')).body;
  assert.equal(ws.qalbiGrants, undefined);
  const lines = [], { log, error } = console;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  process.env.LOG_SILENT = '0';
  try {
    fake.failNext = 1;
    const need = await needByCode('QC-101');
    const gift = await newGift({ donorName: 'متبرع لا يظهر في السجل' });
    await call('POST', `/api/gifts/${gift.id}/allocations`, { needId: need.id, amount: '10' });
    await app.qalbiSync.idle();
    await call('POST', '/api/qalbi/refresh');
    await fetch(base + `/sso?t=${token()}`, { redirect: 'manual' });
  } finally { console.log = log; console.error = error; process.env.LOG_SILENT = '1'; }
  const all = lines.join('\n');
  assert.ok(lines.some(l => l.includes('qalbi_grants_flushed')));
  assert.ok(!all.includes(SECRET), 'secret never logged');
  assert.ok(!all.includes('متبرع لا يظهر في السجل'), 'donor names never logged');
  assert.ok(!/t=[\w-]+\.[\w-]+/.test(all), 'tokens never logged');
});

test('month summary from Qalbi: off without the link; totals turned into riyals; a failure is reported, not thrown', async () => {
  const link = require('../lib/qalbi-link');
  assert.deepEqual(await link.fetchMonthSummary({ on: false }, '2026-12'), { ok: false, reason: 'off' });
  const http = require('node:http');
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${'s'.repeat(40)}`) { res.statusCode = 401; return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ donations: { count: 3, total_halalas: 150000, gifts: 1 }, cases: { added: 1, funded: 1, treatment_started: 0, completed: 0 }, grants: { approved: 1, approved_halalas: 500000 }, now: { raising: 4, urgent: 1, remaining_halalas: 2000000, raised_all_halalas: 9000000 } }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const ok = await link.fetchMonthSummary({ on: true, url, secret: 's'.repeat(40) }, '2026-12');
  assert.equal(ok.ok, true); assert.equal(ok.data.donations.total, 1500); assert.equal(ok.data.grants.approvedAmount, 5000); assert.equal(ok.data.now.remaining, 20000);
  const bad = await link.fetchMonthSummary({ on: true, url, secret: 'x'.repeat(40) }, '2026-12');
  assert.deepEqual(bad, { ok: false, reason: 'status 401' });
  srv.close();
});

// ---------- item 4: applications linked to a case, no double funding ----------

test('item 4: a request is linked to a case, the case cap holds unless a named person overrides, a proven receipt goes to Qalbi and alerts the other requests', async () => {
  linkOn();
  fake.reset();
  fake.cases = [caseItem('QC-401', { remaining_halalas: 4_000_000 })];
  assert.equal((await call('POST', '/api/qalbi/refresh')).status, 200);
  const need = await needByCode('QC-401');
  assert.ok(need, 'the case was pulled from Qalbi');
  const donorA = (await call('POST', '/api/donors', { 'الجهة': 'مؤسسة الاختبار أ', 'رابط الموقع الرسمي': 'https://a.example/' })).body;
  const donorB = (await call('POST', '/api/donors', { 'الجهة': 'مؤسسة الاختبار ب', 'رابط الموقع الرسمي': 'https://b.example/' })).body;
  const put = (id, body) => call('PUT', `/api/applications/${id}`, { date: '2026-12-01', ...body });

  // 1. No case, no request.
  const unlinked = await put(donorA.id, { status: 'تم التقديم', requestedAmount: '30000' });
  assert.equal(unlinked.status, 400);
  assert.match(unlinked.body.error, /اربط الطلب بالحالة/);
  assert.equal((await put(donorA.id, { status: 'تم التقديم', requestedAmount: '30000', needId: need.id })).status, 200);

  // 2. Asking more than the case still needs is refused, unless someone named takes the decision with a reason.
  const over = await put(donorB.id, { status: 'تم التقديم', requestedAmount: '20000', needId: need.id });
  assert.equal(over.status, 400);
  assert.match(over.body.error, /يتجاوز المتبقي/);
  assert.equal((await put(donorB.id, { status: 'تم التقديم', requestedAmount: '20000', needId: need.id, capOverride: { by: 'سارة', reason: '' } })).status, 400, 'a reason is required');
  const overridden = await put(donorB.id, { status: 'تم التقديم', requestedAmount: '20000', needId: need.id, capOverride: { by: 'سارة', reason: 'الجهة أ لا تموّل عادةً المبلغ كاملاً' } });
  assert.equal(overridden.status, 200);
  assert.equal(overridden.body.capOverride.by, 'سارة');
  let funding = (await call('GET', '/api/case-funding')).body;
  let row = funding.cases.find(c => c.needId === String(need.id));
  assert.equal(row.base, 40000);
  assert.equal(row.committed, 50000);
  assert.equal(row.overCommitted, true);
  assert.equal(funding.alerts.length, 0, 'no alert before money is received');
  await app.qalbiSync.idle();
  assert.equal(fake.count('PUT', '/api/radar/grants/r-'), 0, 'nothing goes to Qalbi before money is received');

  // 3. Money received needs its date and a proof from the documents.
  const accepted = { status: 'مقبول', requestedAmount: '30000', approvedAmount: '30000', receivedAmount: '30000', needId: need.id, reference: 'TR-401' };
  const noProof = await put(donorA.id, { ...accepted, receivedOn: '2026-12-10' });
  assert.equal(noProof.status, 400);
  assert.match(noProof.body.error, /إثبات الاستلام إلزامي/);
  const proof = (await call('POST', '/api/documents', { category: 'مالية', displayName: 'إشعار تحويل الجهة أ', status: 'جاهز', url: 'https://drive.example/receipt-a' })).body;
  const received = await put(donorA.id, { ...accepted, receivedOn: '2026-12-10', receiptDocumentId: proof.id });
  assert.equal(received.status, 200, 'recording a receipt is not blocked by the other requests of the case');

  // 4. The receipt goes to Qalbi as a grant for the case, with no patient data.
  await app.qalbiSync.idle();
  const id = `r-donor-${donorA.id}`;
  const sent = fake.calls.filter(c => c.method === 'PUT' && c.path === `/api/radar/grants/${id}`);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { case_code: 'QC-401', amount_halalas: 3_000_000, funder_name: 'مؤسسة الاختبار أ', received_on: '2026-12-10', note: 'منحة مستلمة من جهة مانحة، مسجلة في مرصد قلبي · مرجع TR-401' });
  const view = (await grantsView()).find(g => g.radar_id === id);
  assert.equal(view.label, 'بانتظار اعتماد قلبي');

  // 5. The remaining amount drops and the other open request is alerted.
  funding = (await call('GET', '/api/case-funding')).body;
  row = funding.cases.find(c => c.needId === String(need.id));
  assert.equal(row.receivedHere, 30000);
  assert.equal(row.remaining, 10000);
  assert.equal(funding.alerts.length, 1);
  assert.equal(funding.alerts[0].key, `donor-${donorB.id}`);
  assert.equal(funding.alerts[0].tone, 'urgent', 'it asks 20,000 while 10,000 remain');
  assert.match(funding.alerts[0].text, /المتبقي الآن 10,000 ريال/);

  // 6. Once Qalbi approves, its remaining already counts the money; the receipt can no longer be changed here.
  Object.assign(fake.grants[id], { status: 'approved', decidedAt: '2026-12-11T10:00:00Z', decidedBy: 'مدير قلبي' });
  fake.cases = [caseItem('QC-401', { remaining_halalas: 1_000_000, approved_grants_halalas: 3_000_000 })];
  await call('POST', '/api/qalbi/refresh');
  row = (await call('GET', '/api/case-funding')).body.cases.find(c => c.needId === String(need.id));
  assert.equal(row.base, 10000);
  assert.equal(row.receivedHere, 0, 'not counted twice once Qalbi holds it');
  assert.equal(row.remaining, 10000);
  const change = await put(donorA.id, { ...accepted, receivedOn: '2026-12-11', receiptDocumentId: proof.id });
  assert.equal(change.status, 409);
  assert.match(change.body.error, /اعتمدت قلبي/);
  assert.equal((await app.readDb()).applications[String(donorA.id)].receivedOn, '2026-12-10', 'nothing was changed');
});

// ---------- two radar accounts: موظف رصد and متابعة ----------

async function sessionAs(role, name) {
  const r = await fetch(base + `/sso?t=${token({ role, name, sub: `s-${role}` })}`, { redirect: 'manual' });
  return r.headers.get('set-cookie').split(';')[0];
}
async function callAs(c, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: c }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test('accounts: the oversight account reads everything and changes nothing; the monitor works but cannot import, merge or back up', async () => {
  linkOn();
  const viewer = await sessionAs('radar_oversight', 'متابع تجريبي');
  const monitor = await sessionAs('radar_monitor', 'موظفة رصد تجريبية');
  const status = await callAs(viewer, 'GET', '/api/auth/status');
  assert.equal(status.body.role, 'viewer');
  assert.equal(status.body.roleLabel, 'متابعة');
  assert.equal((await callAs(monitor, 'GET', '/api/auth/status')).body.role, 'monitor');
  assert.equal(status.body.caseAdminUrl, '', 'the case admin link is for admins only');
  assert.equal((await callAs(monitor, 'GET', '/api/auth/status')).body.caseAdminUrl, '');
  const admin = await sessionAs('cases', 'مدير تجريبي');
  assert.match((await callAs(admin, 'GET', '/api/auth/status')).body.caseAdminUrl, /\/admin\/cases$/);
  for (const path of ['/api/workspace', '/api/donors', '/api/operations', '/api/focus']) assert.equal((await callAs(viewer, 'GET', path)).status, 200, path);
  const refused = await callAs(viewer, 'POST', '/api/needs', { name: 'لا تُنشأ' });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /للاطلاع فقط/);
  assert.equal((await callAs(viewer, 'POST', '/api/tasks', { title: 'لا تُنشأ' })).status, 403);
  assert.ok(!(await app.readDb()).needs.some(n => n.name === 'لا تُنشأ'));
  assert.equal((await callAs(viewer, 'POST', '/api/timing', { page: 'operations' })).status, 204, 'page timings still allowed');
  // The monitor does the work, signed with their name; bulk and backup actions stay with the admin.
  const made = await callAs(monitor, 'POST', '/api/needs', { name: 'حالة أنشأها موظف الرصد' });
  assert.equal(made.status, 201);
  for (const [method, path] of [['POST', '/api/backups'], ['POST', '/api/donors/merge'], ['POST', '/api/directory/import'], ['POST', '/api/donors/import']]) {
    assert.equal((await callAs(monitor, method, path, {})).status, 403, path);
  }
  assert.equal((await callAs(viewer, 'POST', '/api/backups', {})).status, 403);
  const entry = (await app.readDb()).activity.find(a => a.type === 'need' && a.summary?.includes('حالة أنشأها موظف الرصد'));
  assert.equal(entry?.by, 'موظفة رصد تجريبية', 'every change carries who made it');
});

test('operations: the log names who did what, each request shows its path, and a deadline passed without a request is missed', async () => {
  linkOn();
  const monitor = await sessionAs('radar_monitor', 'موظفة رصد تجريبية');
  const viewer = await sessionAs('radar_oversight', 'متابع تجريبي');
  const need = (await callAs(monitor, 'POST', '/api/needs', { name: 'حالة متابعة العمليات' })).body;
  const donor = (await callAs(monitor, 'POST', '/api/donors', { 'الجهة': 'مؤسسة المتابعة', 'رابط الموقع الرسمي': 'https://follow.example/' })).body;
  assert.equal((await callAs(monitor, 'PUT', `/api/applications/${donor.id}`, { status: 'قيد التجهيز', date: '', needId: need.id })).status, 200);
  assert.equal((await callAs(monitor, 'PUT', `/api/applications/${donor.id}`, { status: 'تم التقديم', date: '2026-12-01', needId: need.id, requestedAmount: '1000' })).status, 200);
  const late = (await callAs(monitor, 'POST', '/api/manual-opportunities', { title: 'منحة انتهى موعدها', sourceName: 'جهة تجريبية', applicationMethod: 'بوابة', deadline: '2020-01-15' })).body;
  const ops = (await callAs(viewer, 'GET', '/api/operations')).body;
  assert.ok(ops.activity.some(a => a.by === 'موظفة رصد تجريبية' && a.type === 'donor-application'));
  assert.ok(ops.people.includes('موظفة رصد تجريبية'));
  const g = ops.grants.find(x => x.key === `donor-${donor.id}`);
  assert.equal(g.status, 'تم التقديم');
  assert.equal(g.caseName, 'حالة متابعة العمليات');
  assert.deepEqual(g.timeline.map(t => t.parts.find(p => p.field === 'المرحلة')?.to).filter(Boolean), ['قيد التجهيز', 'تم التقديم']);
  assert.ok(g.timeline.every(t => t.by === 'موظفة رصد تجريبية'));
  const m = ops.missed.items.find(x => x.title === 'منحة انتهى موعدها');
  assert.ok(m, 'a passed deadline without a request is missed');
  assert.equal(m.status, 'مرصودة');
  assert.ok(late.id);
  assert.ok(!ops.missed.items.some(x => x.title === 'مؤسسة المتابعة'), 'a request already sent is never missed');
});

test('review items 1–3: full backup is admin-only, unknown Qalbi roles open nothing, production closes when the link is off', async () => {
  linkOn();
  const viewer = await sessionAs('radar_oversight', 'متابع تجريبي');
  const monitor = await sessionAs('radar_monitor', 'موظفة رصد تجريبية');
  assert.equal((await callAs(viewer, 'GET', '/api/backup')).status, 403, 'oversight cannot download the full backup');
  assert.equal((await callAs(monitor, 'GET', '/api/backup')).status, 403, 'monitor cannot download the full backup');
  const admin = await sessionAs('admin', 'مدير تجريبي');
  assert.equal((await callAs(admin, 'GET', '/api/backup')).status, 200, 'admin still can');
  // An unknown role: the hand-off is refused and no session cookie is set.
  const r = await fetch(base + `/sso?t=${token({ role: 'volunteer', name: 'دور غير معروف', sub: 's-x' })}`, { redirect: 'manual' });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(app.radarRoleOf('volunteer'), '');
  assert.equal(app.radarRoleOf('radar_oversight'), 'viewer');
  // Access when the link is off.
  const off = { on: false };
  assert.equal(app.accessMode(off, {}), 'open', 'local work stays open');
  assert.equal(app.accessMode(off, { RAILWAY_ENVIRONMENT_NAME: 'production' }), 'closed');
  assert.equal(app.accessMode(off, { NODE_ENV: 'production', ADMIN_PASSWORD: 'x' }), 'password');
  assert.equal(app.accessMode(off, { NODE_ENV: 'production', RADAR_OPEN_ACCESS: '1' }), 'open', 'open only on purpose');
  assert.equal(app.accessMode({ on: true }, { NODE_ENV: 'production' }), 'link');
});

test('review items 14 and 34: pending changes are never pruned; the verifier is the signed-in person, not a typed name', async () => {
  const monitorLib = require('../monitor.js');
  const state = { changes: {} };
  for (let i = 0; i < monitorLib.CHANGE_LIMIT + 5; i++) state.changes[`p${i}`] = { id: `p${i}`, status: 'تحتاج تحقق', detectedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z` };
  for (let i = 0; i < 10; i++) state.changes[`d${i}`] = { id: `d${i}`, status: 'مستبعد', detectedAt: '2025-01-01T00:00:00Z' };
  monitorLib.pruneChanges(state);
  const left = Object.values(state.changes);
  assert.equal(left.filter(c => c.status === 'تحتاج تحقق').length, monitorLib.CHANGE_LIMIT + 5, 'no pending change dropped');
  assert.equal(left.filter(c => c.status !== 'تحتاج تحقق').length, 0, 'decided ones go first');

  linkOn();
  const monitor = await sessionAs('radar_monitor', 'موظفة رصد تجريبية');
  const made = await callAs(monitor, 'POST', '/api/manual-opportunities', { title: 'فرصة تجريبية للتحقق من الاسم', applicationMethod: 'بوابة الجهة', windowStatus: 'مفتوح', windowVerifiedBy: 'اسم آخر مكتوب', sourceUrl: 'https://example.org/grants' });
  assert.equal(made.status, 201);
  assert.equal(made.body.windowVerifiedBy, 'موظفة رصد تجريبية');
});

test('review item 38: the same Qalbi payload pulled again is «unchanged» for every case, even with a new export time', () => {
  const db = { needs: [], activity: [] };
  const payload = at => ({ generated_at: at, cases: [caseItem('QX-1'), caseItem('QX-2', { stage: 'funded', stage_label: 'اكتمل التمويل' })] });
  assert.equal(link.applyCases(db, payload('2026-12-13T10:00:00Z'), new Date('2026-12-13T10:00:00Z')).created, 2);
  const again = link.applyCases(db, payload('2026-12-13T10:15:00Z'), new Date('2026-12-13T10:15:00Z'));
  assert.equal(again.unchanged, 2);
  assert.equal(again.updated, 0);
  const moved = link.applyCases(db, { ...payload('2026-12-13T10:30:00Z'), cases: [caseItem('QX-1', { raised_halalas: 2_000_000, remaining_halalas: 3_000_000 }), caseItem('QX-2', { stage: 'funded', stage_label: 'اكتمل التمويل' })] }, new Date('2026-12-13T10:30:00Z'));
  assert.equal(moved.updated, 1);
  assert.equal(moved.unchanged, 1);
});

test('Rasid: a pull is «unchanged» after the store reorders the saved keys (Postgres JSONB), and logs which field moved', () => {
  // JSONB sorts keys by length, then bytes: the saved copy no longer has the order the pull built.
  const jsonbOrder = v => Array.isArray(v) ? v.map(jsonbOrder) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)).map(k => [k, jsonbOrder(v[k])])) : v;
  const db = { needs: [], activity: [] };
  const payload = at => ({ generated_at: at, cases: [caseItem('QJ-1'), caseItem('QJ-2', { stage: 'funded', stage_label: 'اكتمل التمويل' })] });
  link.applyCases(db, payload('2026-12-13T10:00:00Z'), new Date('2026-12-13T10:00:00Z'));
  const saved = JSON.parse(JSON.stringify(jsonbOrder(db)));
  assert.notEqual(JSON.stringify(saved.needs[0].qalbi), JSON.stringify(db.needs[0].qalbi), 'the reorder is real');
  const again = link.applyCases(saved, payload('2026-12-13T10:15:00Z'), new Date('2026-12-13T10:15:00Z'));
  assert.deepEqual({ updated: again.updated, unchanged: again.unchanged }, { updated: 0, unchanged: 2 });
  const lines = [];
  const orig = console.log, silent = process.env.LOG_SILENT;
  console.log = (...a) => lines.push(a.join(' '));
  delete process.env.LOG_SILENT;
  try {
    const moved = link.applyCases(jsonbOrder(saved), { ...payload('2026-12-13T10:30:00Z'), cases: [caseItem('QJ-1', { raised_halalas: 2_000_000, remaining_halalas: 3_000_000 }), caseItem('QJ-2', { stage: 'funded', stage_label: 'اكتمل التمويل' })] }, new Date('2026-12-13T10:30:00Z'));
    assert.deepEqual({ updated: moved.updated, unchanged: moved.unchanged }, { updated: 1, unchanged: 1 });
  } finally { console.log = orig; if (silent !== undefined) process.env.LOG_SILENT = silent; }
  const changedLine = lines.find(l => l.includes('qalbi_case_changed'));
  assert.ok(changedLine && /availableAmount/.test(changedLine) && /QJ-1/.test(changedLine), changedLine);
});

test('review item 46: role matrix, one row per action, for the three radar accounts and an unknown Qalbi role', async () => {
  linkOn();
  const who = { admin: await sessionAs('admin', 'مدير تجريبي'), monitor: await sessionAs('radar_monitor', 'موظفة رصد تجريبية'), viewer: await sessionAs('radar_oversight', 'متابع تجريبي') };
  const refused = s => s === 403, allowed = s => s !== 403 && s !== 401;
  // [method, path, body, admin, monitor, viewer]
  const matrix = [
    ['GET', '/api/workspace', undefined, allowed, allowed, allowed],
    ['GET', '/api/focus', undefined, allowed, allowed, allowed],
    ['POST', '/api/tasks', { title: 'مهمة مصفوفة الأدوار' }, allowed, allowed, refused],
    ['POST', '/api/needs', { name: 'احتياج مصفوفة الأدوار' }, allowed, allowed, refused],
    ['GET', '/api/backup', undefined, allowed, refused, refused],
    ['POST', '/api/backups', {}, allowed, refused, refused],
    ['POST', '/api/donors/import', { rows: [] }, allowed, refused, refused],
    ['POST', '/api/donors/merge', {}, allowed, refused, refused],
    ['POST', '/api/directory/import', {}, allowed, refused, refused],
  ];
  for (const [method, path, body, ...expect] of matrix) {
    for (const [i, role] of ['admin', 'monitor', 'viewer'].entries()) {
      const { status } = await callAs(who[role], method, path, body);
      assert.ok(expect[i](status), `${role} ${method} ${path} → ${status}`);
    }
  }
  // An unknown Qalbi role gets no session at all.
  const r = await fetch(base + `/sso?t=${token({ role: 'volunteer', name: 'غير معروف', sub: 's-x' })}`, { redirect: 'manual' });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('set-cookie'), null);
});
