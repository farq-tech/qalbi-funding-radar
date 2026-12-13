'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../lib/store');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qalbi-store-'));

test('file store reads nothing, then what was written', async () => {
  const dir = tempDir(), s = createStore({ dataDir: dir });
  assert.equal(await s.readRaw('workspace'), null);
  await s.writeRaw('workspace', '{"a":1}');
  assert.equal(await s.readRaw('workspace'), '{"a":1}');
  assert.ok(fs.existsSync(path.join(dir, 'qalbi-workspace.json')));
  fs.rmSync(dir, { recursive: true });
});

// Postgres: runs only with TEST_DATABASE_URL pointing at a throwaway database.
const url = process.env.TEST_DATABASE_URL;
test('postgres store imports the volume file once and never overwrites newer data with it', { skip: !url }, async () => {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query('DROP TABLE IF EXISTS radar_documents');
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'qalbi-workspace.json'), JSON.stringify({ needs: [{ id: 'n1' }] }));
  fs.writeFileSync(path.join(dir, 'opportunity-monitor.json'), '{broken');
  const s = createStore({ dataDir: dir, databaseUrl: url });
  try {
    assert.deepEqual(JSON.parse(await s.readRaw('workspace')), { needs: [{ id: 'n1' }] });
    // An unreadable file is not imported and stays on the volume as it was.
    assert.equal(await s.readRaw('monitor'), null);
    assert.equal(fs.readFileSync(path.join(dir, 'opportunity-monitor.json'), 'utf8'), '{broken');
    await s.writeRaw('workspace', JSON.stringify({ needs: [{ id: 'n2' }] }));
    // A fresh process (new store) must read the database, not re-import the older file.
    const again = createStore({ dataDir: dir, databaseUrl: url });
    assert.deepEqual(JSON.parse(await again.readRaw('workspace')), { needs: [{ id: 'n2' }] });
    await again.close();
    // The volume file is left untouched.
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'qalbi-workspace.json'), 'utf8')), { needs: [{ id: 'n1' }] });
    const row = (await admin.query("SELECT imported_from FROM radar_documents WHERE key='workspace'")).rows[0];
    assert.equal(row.imported_from, 'qalbi-workspace.json');
  } finally {
    await s.close();
    await admin.query('DROP TABLE IF EXISTS radar_documents');
    await admin.end();
    fs.rmSync(dir, { recursive: true });
  }
});

test('review item 35: the Postgres activity log only grows; a line cannot be changed or removed', { skip: !url }, async () => {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query('DROP TABLE IF EXISTS radar_events CASCADE');
  const s = createStore({ dataDir: tempDir(), databaseUrl: url });
  try {
    await s.appendEvents([{ at: '2026-12-01T10:00:00.000Z', by: 'أ', type: 'task', id: 'x1', action: 'create', summary: 'أول' }]);
    await s.appendEvents([{ at: '2026-12-01T11:00:00.000Z', by: 'ب', type: 'need', id: 'x2', action: 'update', summary: 'ثانٍ' }]);
    const all = await s.readEvents();
    assert.equal(all.total, 2);
    assert.equal(all.events[0].summary, 'ثانٍ', 'newest first');
    assert.equal((await s.readEvents({ by: 'أ' })).events.length, 1);
    assert.equal((await s.readEvents({ ref: 'x2' })).events[0].by, 'ب');
    await assert.rejects(admin.query('DELETE FROM radar_events'), /append-only/);
    await assert.rejects(admin.query(`UPDATE radar_events SET event='{}'`), /append-only/);
    assert.equal((await s.readEvents()).total, 2);
  } finally {
    await s.close();
    await admin.query('DROP TABLE IF EXISTS radar_events CASCADE');
    await admin.end();
  }
});

test('an unreachable database gives the team a plain Arabic 503, never the driver message', async () => {
  const dir = tempDir();
  process.env.LOG_SILENT = '1';
  const s = createStore({ dataDir: dir, databaseUrl: 'postgres://radar:unused@127.0.0.1:1/radar' });
  for (const call of [() => s.readRaw('workspace'), () => s.writeRaw('workspace', '{}')]) {
    await assert.rejects(call, error => error.status === 503 && /قاعدة البيانات/.test(error.message) && !/127\.0\.0\.1|ECONNREFUSED/.test(error.message));
  }
  await s.close();
  fs.rmSync(dir, { recursive: true });
});

test('postgres store: two processes writing the same document never lose a write silently (review item 13)', { skip: !url }, async () => {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query('DROP TABLE IF EXISTS radar_documents');
  const dir = tempDir();
  process.env.LOG_SILENT = '1';
  const oldInstance = createStore({ dataDir: dir, databaseUrl: url });
  const newInstance = createStore({ dataDir: dir, databaseUrl: url });
  try {
    // Both start from nothing; the first insert wins and the second is told, not silently dropped.
    assert.equal(await oldInstance.readRaw('workspace'), null);
    assert.equal(await newInstance.readRaw('workspace'), null);
    await oldInstance.writeRaw('workspace', JSON.stringify({ needs: ['a'] }));
    await assert.rejects(newInstance.writeRaw('workspace', JSON.stringify({ needs: ['b'] })), e => e.code === 'STORE_CONFLICT' && e.status === 409);
    // After the conflict the next read goes to the database (no stale cache) and a write on top of it succeeds.
    const fresh = JSON.parse(await newInstance.readRaw('workspace'));
    assert.deepEqual(fresh, { needs: ['a'] });
    await newInstance.writeRaw('workspace', JSON.stringify({ needs: [...fresh.needs, 'b'] }));
    // The old instance still holds the older revision: its write is refused, and the newer data stays.
    await assert.rejects(oldInstance.writeRaw('workspace', JSON.stringify({ needs: ['a', 'stale'] })), e => e.code === 'STORE_CONFLICT');
    const row = (await admin.query("SELECT value, rev FROM radar_documents WHERE key='workspace'")).rows[0];
    assert.deepEqual(row.value, { needs: ['a', 'b'] });
    assert.equal(Number(row.rev), 1);
    // A forced write (a restore) always lands.
    await oldInstance.writeRaw('workspace', JSON.stringify({ needs: ['restored'] }), { force: true });
    assert.deepEqual((await admin.query("SELECT value FROM radar_documents WHERE key='workspace'")).rows[0].value, { needs: ['restored'] });
    // Only one process runs a locked job at a time; the other is told by an undefined result.
    let release;
    const held = oldInstance.withLock('radar-monitor-scan', () => new Promise(resolve => { release = () => resolve(true); }));
    await new Promise(r => setTimeout(r, 100));
    assert.equal(await newInstance.withLock('radar-monitor-scan', async () => true), undefined);
    release();
    assert.equal(await held, true);
    assert.equal(await newInstance.withLock('radar-monitor-scan', async () => true), true);
  } finally {
    await oldInstance.close();
    await newInstance.close();
    await admin.query('DROP TABLE IF EXISTS radar_documents');
    await admin.end();
    fs.rmSync(dir, { recursive: true });
  }
});
