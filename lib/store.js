'use strict';
// Where the radar keeps its two documents: the team's workspace and the opportunity monitor's state.
//
// With DATABASE_URL set (production), they live in Postgres, table radar_documents, one JSONB row each.
// The first time a document is read and has no row, the matching JSON file on the data volume is imported
// once; the file itself is left untouched as a fallback copy.
// Without DATABASE_URL (local development, tests) they stay JSON files in DATA_DIR, as before.
//
// Reads and writes are raw JSON text, so the callers keep their own parsing, defaults and corrupt-file handling.

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const log = require('./log');

const FILES = { workspace: 'qalbi-workspace.json', monitor: 'opportunity-monitor.json' };

function fileStore(dataDir) {
  const file = key => path.join(dataDir, FILES[key]);
  return {
    kind: 'file',
    async readRaw(key) {
      try { return await fs.readFile(file(key), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    async writeRaw(key, raw) {
      await fs.mkdir(dataDir, { recursive: true });
      const target = file(key), temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      const handle = await fs.open(temp, 'w', 0o600);
      try { await handle.writeFile(raw); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(temp, target);
    },
    async close() {},
  };
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS radar_documents (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  imported_from text
)`;

/**
 * A database failure becomes a 503 with a plain Arabic message for the team; the driver's own
 * message (host, port, SQL detail) stays in the server log only.
 */
function unavailable(error, operation) {
  if (error?.status) return error;
  log.error('store_unavailable', { operation, error });
  return Object.assign(new Error(operation === 'write'
    ? 'تعذر حفظ التغيير لأن قاعدة البيانات غير متاحة الآن. لم يُحفظ شيء؛ أعد المحاولة بعد قليل.'
    : 'تعذر الوصول إلى قاعدة البيانات الآن. أعد المحاولة بعد قليل.'), { status: 503, code: 'STORE_UNAVAILABLE', cause: error });
}

function postgresStore(databaseUrl, dataDir) {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: databaseUrl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  pool.on('error', error => log.error('store_pool_error', { error }));
  let ready = null;
  const files = fileStore(dataDir);
  // This process is the only writer of its documents (one replica), so the last text read or written is
  // kept in memory: a page's several reads no longer each fetch and transfer the whole document from
  // Postgres. A short lifetime still picks up a change made outside the app (a restore by hand).
  const CACHE_MS = 60_000;
  const cache = new Map();
  const imported = new Set();

  function init() {
    ready ||= pool.query(SCHEMA).then(() => log.info('store_ready', { kind: 'postgres' }), error => { ready = null; throw error; });
    return ready;
  }

  // One-time import of the volume's JSON file into an empty row. ON CONFLICT keeps whatever is already there,
  // so a second instance or a restart never overwrites newer data with the old file.
  async function importFile(key) {
    if (imported.has(key)) return;
    const raw = await files.readRaw(key);
    if (raw === null) { imported.add(key); return; }
    let parsed;
    try { parsed = JSON.parse(raw); } catch {
      log.error('store_import_skipped', { key, reason: 'file not valid JSON; left on the volume untouched' });
      return;
    }
    const result = await pool.query(
      'INSERT INTO radar_documents (key, value, imported_from) VALUES ($1, $2::jsonb, $3) ON CONFLICT (key) DO NOTHING',
      [key, JSON.stringify(parsed), FILES[key]]);
    imported.add(key);
    if (result.rowCount) log.info('store_imported', { key, from: FILES[key], bytes: Buffer.byteLength(raw) });
  }

  return {
    kind: 'postgres',
    async readRaw(key) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.raw;
      try {
        await init();
        let row = (await pool.query('SELECT value::text AS raw FROM radar_documents WHERE key = $1', [key])).rows[0];
        if (!row) {
          await importFile(key);
          row = (await pool.query('SELECT value::text AS raw FROM radar_documents WHERE key = $1', [key])).rows[0];
        }
        const raw = row ? row.raw : null;
        if (raw !== null) cache.set(key, { raw, at: Date.now() });
        return raw;
      } catch (error) { throw unavailable(error, 'read'); }
    },
    async writeRaw(key, raw) {
      try {
        await init();
        await pool.query(
          `INSERT INTO radar_documents (key, value) VALUES ($1, $2::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, raw]);
        cache.set(key, { raw, at: Date.now() });
      } catch (error) { cache.delete(key); throw unavailable(error, 'write'); }
    },
    async close() { await pool.end(); },
  };
}

function createStore({ dataDir, databaseUrl } = {}) {
  return databaseUrl ? postgresStore(databaseUrl, dataDir) : fileStore(dataDir);
}

let shared = null;
/** The process-wide store, chosen from the environment the first time it is asked for. */
function store() {
  shared ||= createStore({
    dataDir: process.env.DATA_DIR || path.join(__dirname, '..', '.monitor-data'),
    databaseUrl: process.env.DATABASE_URL || '',
  });
  return shared;
}

module.exports = { store, createStore, FILES, unavailable };
