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
