'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-night-'));
const monitor = require('../monitor');

test('scheduled scans run only at night in Riyadh: a full scan once, then directory batches', async () => {
  const calls = [];
  const run = async (ids, options) => { calls.push(options?.directoryOnly ? 'directory' : 'full'); };
  assert.equal(await monitor.nightTick(Date.parse('2026-12-25T09:00:00Z'), run), 'day'); // 12:00 in Riyadh
  assert.equal(await monitor.nightTick(Date.parse('2026-12-25T21:30:00Z'), run), 'full'); // 00:30, no scan stored yet
  assert.deepEqual(calls, ['full']);
  assert.equal(monitor.isNight(Date.parse('2026-12-26T02:59:00Z')), true);  // 05:59
  assert.equal(monitor.isNight(Date.parse('2026-12-26T03:00:00Z')), false); // 06:00
});
