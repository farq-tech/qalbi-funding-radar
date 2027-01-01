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

test('by day the announcement pages are read every two hours, and nothing else', async () => {
  const fs = require('node:fs'), path = require('node:path'), file = path.join(process.env.DATA_DIR, 'opportunity-monitor.json'), before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const calls = [], run = async ids => { calls.push(ids); }, at = (iso, last) => { fs.writeFileSync(file, JSON.stringify({ sources: last ? { 'hub-roznamah': { lastAttemptAt: last } } : {} })); return monitor.dayTick(Date.parse(iso), run); };
  try {
    assert.equal(await at('2027-01-02T09:00:00Z', '2027-01-02T08:00:00Z'), 'recent');
    assert.equal(await at('2027-01-02T10:00:00Z', '2027-01-02T08:02:00Z'), 'announcements');
    assert.equal(await at('2027-01-02T21:30:00Z'), 'night');
    assert.equal(calls.length, 1); assert.ok(calls[0].includes('grant-announcements') && calls[0].includes('hub-jazeel')); assert.ok(calls[0].every(id => !/^funder-|^donor-/.test(id)));
  } finally { if (before) fs.writeFileSync(file, before); else fs.rmSync(file, { force: true }); }
});
