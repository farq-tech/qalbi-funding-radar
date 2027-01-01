'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process'), { once } = require('node:events');
const relay = require('../lib/saudi-relay'), monitor = require('../monitor'), hubs = require('../lib/grant-hubs');
const script = fs.readFileSync(path.join(__dirname, '../scripts/saudi-relay.sh'), 'utf8'), python = script.match(/<<'PY'\n([\s\S]*?)\nPY\n/)[1];
const TOKEN = 't'.repeat(32);
const withRelay = async (url, run) => { Object.assign(process.env, { SAUDI_RELAY_URL: url, SAUDI_RELAY_TOKEN: TOKEN }); try { return await run(); } finally { delete process.env.SAUDI_RELAY_URL; delete process.env.SAUDI_RELAY_TOKEN; } };

test('the relay and the radar list the same sites, and none that refuse automated reading', () => {
  assert.deepEqual([...python.match(/HOSTS = \{([^}]*)\}/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]), relay.HOSTS);
  for (const host of ['sabq.org', 'aljazirabank.com.sa', 'hailah.sa', 'kaec.net', 'tawuniya.com', 'sabic.com']) assert.equal(relay.listed(`https://${host}/`), false);
  assert.equal(relay.listed('https://www.sab.com/ar'), true);
  for (const url of ['http://ehsan.sa/', 'https://partner.ehsan.sa/', 'https://notehsan.sa/', 'nonsense']) assert.equal(relay.listed(url), false);
});

test('without the relay the sites stay manual; with it they are read and الوطن joins the newspapers', async () => {
  const donors = [{ id: 1, 'الجهة': 'جهة', 'رابط مصدر الرصد': 'https://abh.org.sa/' }, { id: 2, 'الجهة': 'بنك', 'رابط مصدر الرصد': 'https://www.aljazirabank.com.sa/' }];
  const manual = () => { const all = monitor.buildSources(donors, {}); return ['ehsan-news', 'donor-1', 'donor-2', 'tabarru-national'].map(id => all.find(s => s.id === id).manualOnly); };
  const alwatan = () => hubs.activeHubs().some(h => h.id === 'hub-press-alwatan') && monitor.buildSources([], {}).some(s => s.id === 'hub-press-alwatan');
  assert.deepEqual(manual(), [true, true, true, true]); assert.equal(alwatan(), false);
  await withRelay('http://127.0.0.1:1', () => { assert.deepEqual(manual().map(Boolean), [false, false, true, true]); assert.equal(alwatan(), true); });
});

test('only a listed site goes to the relay, as CONNECT with the token; the rest go direct', async () => {
  const seen = [], server = net.createServer(socket => { socket.on('error', () => {}); socket.once('data', d => { seen.push(String(d)); socket.end('HTTP/1.1 502 Refused\r\n\r\n'); }); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const real = globalThis.fetch; globalThis.fetch = async url => `direct ${url}`;
  try {
    await withRelay(`http://127.0.0.1:${server.address().port}`, async () => {
      assert.equal(await relay.relayFetch('https://rf.org.sa/news/'), 'direct https://rf.org.sa/news/');
      assert.equal(seen.length, 0);
      await assert.rejects(relay.relayFetch('https://ehsan.sa/mediacenter', { signal: AbortSignal.timeout(5000) }), error => error.message === 'fetch failed' && error.cause.code === 'RELAY_502');
      assert.match(seen[0], /^CONNECT ehsan\.sa:443 /); assert.match(seen[0], new RegExp(`proxy-authorization: Bearer ${TOKEN}`, 'i'));
    });
    server.close(); await once(server, 'close');
    await withRelay('http://127.0.0.1:1', () => assert.rejects(relay.relayFetch('https://ehsan.sa/'), error => error.cause.code === 'RELAY_DOWN'));
    assert.match(require('../lib/plain-error').plainError('fetch failed (RELAY_DOWN)'), /الخادم الوسيط/);
  } finally { globalThis.fetch = real; server.close(); }
});

test('the relay refuses a wrong token, another site, another port and a plain request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-')), file = path.join(dir, 'relay.py'); fs.writeFileSync(file, python);
  const probe = net.createServer().listen(0, '127.0.0.1'); await once(probe, 'listening'); const port = probe.address().port; probe.close(); await once(probe, 'close');
  const child = spawn('python3', [file], { env: { ...process.env, RELAY_TOKEN: TOKEN, RELAY_PORT: String(port) }, stdio: 'ignore' });
  const ask = (line, token = TOKEN) => new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1', () => s.write(`${line} HTTP/1.1\r\nProxy-Authorization: Bearer ${token}\r\n\r\n`)); s.once('data', d => { resolve(Number(String(d).split(' ')[1])); s.destroy(); }); s.once('error', reject); });
  try {
    let first; for (let i = 0; i < 50 && first === undefined; i++) first = await ask('CONNECT ehsan.sa:443', 'wrong').catch(() => new Promise(r => setTimeout(r, 100)));
    assert.equal(first, 407);
    assert.equal(await ask('CONNECT example.com:443'), 403);
    assert.equal(await ask('CONNECT ehsan.sa:22'), 403);
    assert.equal(await ask('GET http://ehsan.sa/'), 405);
  } finally { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
