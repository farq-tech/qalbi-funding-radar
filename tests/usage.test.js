'use strict';
// The usage log: who signed in, when, and what they changed; for the Qalbi administrator alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-usage-'));
const SECRET = crypto.randomBytes(32).toString('base64url');
Object.assign(process.env, { DATA_DIR, LOG_SILENT: '1', MONITOR_DISABLED: '1', SEED_DISABLED: '1', QALBI_RADAR_SECRET: SECRET, QALBI_URL: 'http://127.0.0.1:9' });
const link = require('../lib/qalbi-link');
const app = require('../server');
const { createUsage, usageView, deviceOf, GAP_MS } = require('../lib/usage');
const { createStore } = require('../lib/store');

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
let base, server;
test.before(async () => { server = app.createAppServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server?.close());

async function signIn(role, name) {
  const t = link.signSsoToken({ sub: `s-${name}`, name, role, exp: Math.floor(Date.now() / 1000) + 60, nonce: crypto.randomBytes(16).toString('base64url') }, SECRET);
  const r = await fetch(`${base}/sso?t=${t}`, { redirect: 'manual', headers: { 'user-agent': WINDOWS } });
  return r.headers.get('set-cookie').split(';')[0];
}
async function call(cookie, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': WINDOWS, cookie }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test('the administrator sees who came in, the pages they opened and what they changed; no other role does', async () => {
  const employee = await signIn('radar_monitor', 'موظفة');
  assert.equal((await call(employee, 'POST', '/api/visit', { page: 'tasks' })).status, 204);
  assert.equal((await call(employee, 'POST', '/api/visit', { page: '<b>x' })).status, 204);
  assert.equal((await call(employee, 'POST', '/api/tasks', { title: 'اتصال بجهة' })).status, 201);
  const viewer = await signIn('radar_oversight', 'متابع');
  assert.equal((await call(viewer, 'POST', '/api/visit', { page: 'operations' })).status, 204, 'reading accounts are counted too');
  for (const role of ['radar_monitor', 'radar_oversight', 'cases', 'medical', 'finance', 'comms']) {
    const cookie = await signIn(role, `دور ${role}`);
    assert.equal((await call(cookie, 'GET', '/api/usage')).status, 403, role);
    assert.equal((await call(cookie, 'GET', '/api/auth/status')).body.usageLog, false, role);
  }
  const admin = await signIn('admin', 'المدير');
  assert.equal((await call(admin, 'GET', '/api/auth/status')).body.usageLog, true);
  const { status, body } = await call(admin, 'GET', '/api/usage?days=7');
  assert.equal(status, 200);
  const person = body.people.find(p => p.name === 'موظفة');
  assert.deepEqual([person.visits, person.changes, person.days, person.me], [1, 1, 1, false]);
  assert.equal(body.people.find(p => p.name === 'المدير').me, true);
  assert.equal(body.people.find(p => p.name === 'متابع').changes, 0);
  const visit = body.entries.find(e => e.name === 'موظفة');
  assert.equal(visit.signedIn, true);
  assert.equal(visit.device, 'كروم على ويندوز');
  assert.deepEqual(visit.pages, ['tasks']);
  assert.equal(visit.changes[0].summary, 'اتصال بجهة');
  assert.ok(body.recordingSince);
});

test('without a session nothing is recorded or shown', async () => {
  assert.equal((await fetch(`${base}/api/usage`)).status, 401);
  assert.equal((await fetch(`${base}/api/visit`, { method: 'POST', body: '{}' })).status, 401);
});

async function visitsBehaviour(store) {
  let now = Date.parse('2027-01-10T08:00:00Z');
  const make = () => createUsage({ store: () => store, now: () => now });
  const who = { sub: 'a', name: 'أ', role: 'monitor' };
  let usage = make();
  await usage.touch(who, { page: 'home', userAgent: WINDOWS });
  now += 20 * 60_000;
  usage = make(); // a deploy in the middle of the visit
  await usage.touch(who, { page: 'tasks', userAgent: WINDOWS });
  assert.equal((await store.readVisits()).length, 1);
  now += GAP_MS + 1;
  await usage.touch(who, { page: 'home', userAgent: WINDOWS });
  const visits = await store.readVisits();
  assert.equal(visits.length, 2);
  assert.ok(visits.some(v => v.pages.join() === 'home,tasks' && v.lastAt === '2027-01-10T08:20:00.000Z'));
  assert.equal(await store.firstVisitAt(), '2027-01-10T08:00:00.000Z');
  now += 181 * 86_400_000;
  await usage.touch(who, { page: 'home', userAgent: WINDOWS });
  assert.equal((await store.readVisits()).length, 1, 'visits past their keeping time are removed');
}
test('a gap of more than 30 minutes starts a new visit, a restart does not, and old visits are removed', () =>
  visitsBehaviour(createStore({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-visits-')) })));

test('the same in Postgres', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const s = createStore({ dataDir: DATA_DIR, databaseUrl: process.env.TEST_DATABASE_URL });
  try { await s.deleteVisitsBefore('2999-01-01'); await visitsBehaviour(s); } finally { await s.deleteVisitsBefore('2999-01-01'); await s.close(); }
});

test('changes saved before visits were recorded still show under their name; the radar\'s own work does not', () => {
  const at = '2026-12-01T10:00:00.000Z';
  const view = usageView({ events: [{ at, by: 'سارة', type: 'task', action: 'create', summary: 'مهمة' }, { at, type: 'task', action: 'create', summary: 'آلية' }, { at, by: 'سارة', type: 'need', action: 'qalbi-update' }] });
  assert.equal(view.people.length, 1);
  assert.deepEqual([view.people[0].name, view.people[0].changes, view.people[0].visits], ['سارة', 1, 0]);
  assert.equal(view.entries[0].kind, 'changes');
});

test('devices are named roughly', () => {
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'سفاري على آيفون');
  assert.equal(deviceOf(`${WINDOWS} Edg/143.0`), 'إيدج على ويندوز');
  assert.equal(deviceOf(''), 'جهاز غير معروف');
});
