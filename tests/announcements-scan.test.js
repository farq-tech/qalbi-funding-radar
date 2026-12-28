'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-announce-'));
process.env.MONITOR_HOST_INTERVAL_MS = '0';
const monitor = require('../monitor');
const { riyadhDate } = require('../lib/core');

const BASE = 'https://almonasib.sa/' + encodeURIComponent('صفحة-إعلانات-الجهات-المانحة') + '/';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const words = d => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

test('a scan of the announcements page adds an open round once as unverified, logs a closed one, and leaves the night scan due', async () => {
  const soon = riyadhDate(new Date(Date.now() + 3 * 86400000));
  const pages = { 9001: ['وقف الغيث الجديد يعلن عن بدء استقبال طلبات المنح', riyadhDate(), soon], 9002: ['وقف قديم يعلن عن بدء استقبال طلبات المنح', '2025-02-01', '2025-02-05'], 9003: null };
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url), id = u.match(/\/(900\d)$/)?.[1];
    const ok = body => ({ status: 200, ok: true, url: u, text: async () => body, headers: { get: k => (k === 'content-type' ? 'text/html' : null) } });
    if (u.endsWith('/robots.txt')) return ok('User-agent: *\nAllow: /');
    if (u.endsWith('/sitemap.xml')) return ok(Object.keys(pages).map(n => `<url><loc>${BASE}${n}</loc><lastmod>2026-01-01T00:00:00+03:00</lastmod></url>`).join(''));
    if (!pages[id]) return { status: 404, ok: false, text: async () => '', headers: { get: () => null } };
    const [title, from, to] = pages[id];
    return ok(`<h1>${title}</h1><div class="bp-prose">تفاصيل</div><div class="bp-info-dates"><b>يبدأ:</b> ${words(from)} <b>ينتهي:</b> ${words(to)}</div><a class="bp-apply-btn" href="https://portal.example/">تقديم</a>`);
  };
  try { await monitor.runMonitor(['grant-announcements']); await monitor.runMonitor(['grant-announcements']); } finally { globalThis.fetch = original; }
  const found = await monitor.getOpportunities();
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].sourceName, found[0].windowStatus, found[0].deadline, found[0].applicationUrl], ['وقف الغيث الجديد', 'يحتاج تحقق', soon, 'https://portal.example/']);
  assert.deepEqual(Object.keys(await monitor.getCycles()).sort(), ['9001', '9002'], 'a page that failed is not marked as read');
  const calls = [];
  await monitor.nightTick(Date.parse('2030-01-01T21:30:00Z'), async (ids, o) => { calls.push(o?.directoryOnly ? 'directory' : 'full'); });
  assert.deepEqual(calls, ['full']);
  assert.equal((await monitor._test.readState()).status.lastFullRunAt, null, 'a chosen source is not the full scan');
});
