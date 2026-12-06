'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRobots, isAllowed, createFetcher, retryAfterMs } = require('../lib/fetcher');

test('robots.txt: longest match wins, Allow wins ties, our agent group preferred', () => {
  const robots = parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: QalbiOpportunityRadar\nDisallow: /private\nAllow: /private/grants\nCrawl-delay: 3\n`);
  assert.equal(robots.crawlDelay, 3);
  assert.equal(isAllowed(robots, 'https://a.org/news'), true);
  assert.equal(isAllowed(robots, 'https://a.org/private/x'), false);
  assert.equal(isAllowed(robots, 'https://a.org/private/grants/1'), true);
  const generic = parseRobots('User-agent: *\nDisallow: /admin\nDisallow: /*.pdf$\n');
  assert.equal(isAllowed(generic, 'https://a.org/admin/panel'), false);
  assert.equal(isAllowed(generic, 'https://a.org/file.pdf'), false);
  assert.equal(isAllowed(generic, 'https://a.org/file.pdf?x=1'), true);
  assert.equal(isAllowed(parseRobots(''), 'https://a.org/anything'), true);
});

function fakeResponse(status, body = '', headers = {}) {
  return { status, ok: status >= 200 && status < 300, text: async () => body, headers: { get: key => headers[key.toLowerCase()] ?? null } };
}

test('politeFetch refuses pages disallowed by robots.txt without fetching them', async () => {
  const calls = [];
  const fetcher = createFetcher({ fetchImpl: async url => { calls.push(url); return url.endsWith('/robots.txt') ? fakeResponse(200, 'User-agent: *\nDisallow: /secret') : fakeResponse(200, 'ok'); }, sleep: async () => {} });
  await assert.rejects(fetcher.politeFetch('https://x.org/secret/page'), error => error.robotsBlocked === true);
  const ok = await fetcher.politeFetch('https://x.org/public');
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, ['https://x.org/robots.txt', 'https://x.org/public']); // robots fetched once (cached)
});

test('politeFetch treats a missing robots.txt as allow-all', async () => {
  const fetcher = createFetcher({ fetchImpl: async url => url.endsWith('/robots.txt') ? fakeResponse(404) : fakeResponse(200, 'ok'), sleep: async () => {} });
  assert.equal((await fetcher.politeFetch('https://y.org/a')).status, 200);
});

test('requests to the same host are serialised with spacing', async () => {
  process.env.MONITOR_HOST_INTERVAL_MS = '50';
  const order = [], sleeps = [];
  const fetcher = createFetcher({ fetchImpl: async url => { order.push(url); return fakeResponse(200, ''); }, sleep: async ms => { sleeps.push(ms); } });
  await Promise.all([fetcher.politeFetch('https://z.org/1', {}, { checkRobots: false }), fetcher.politeFetch('https://z.org/2', {}, { checkRobots: false })]);
  assert.deepEqual(order, ['https://z.org/1', 'https://z.org/2']);
  assert.ok(sleeps.includes(50));
  delete process.env.MONITOR_HOST_INTERVAL_MS;
});

test('retryAfterMs parses seconds and HTTP dates', () => {
  assert.equal(retryAfterMs('120'), 120000);
  assert.equal(retryAfterMs(new Date(Date.now() + 60000).toUTCString()) > 50000, true);
  assert.equal(retryAfterMs(''), null);
});
