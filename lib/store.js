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

const FILES = { workspace: 'qalbi-workspace.json', directory: 'qalbi-directory.json', monitor: 'opportunity-monitor.json' };
// Review item 35: the activity log, kept apart from the workspace and only ever appended to, so neither the
// 1,000-entry window in the workspace nor a backup restore can remove history.
const EVENTS_FILE = 'activity-log.jsonl';
// Visits by signed-in people (lib/usage.js): apart from the change log, and removed after their keeping time.
const VISITS_FILE = 'usage-visits.json';

/** Newest first, optionally filtered by who did it, the record it is about, or its type. */
function filterEvents(events, { limit = 500, by = '', ref = '', type = '' } = {}) {
  const out = [];
  for (let i = events.length - 1; i >= 0 && out.length < limit; i--) {
    const e = events[i];
    if (by && e.by !== by) continue;
    if (ref && String(e.id ?? '') !== String(ref)) continue;
    if (type && e.type !== type) continue;
    out.push(e);
  }
  return out;
}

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
    async withLock(name, fn) { return fn(); },
    async loadSessions() { return []; },
    async saveSession() {},
    async deleteSession() {},
    async appendEvents(events) {
      if (!events.length) return;
      await fs.mkdir(dataDir, { recursive: true });
      await fs.appendFile(path.join(dataDir, EVENTS_FILE), events.map(e => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 });
    },
    async readEvents(options = {}) {
      let text = '';
      try { text = await fs.readFile(path.join(dataDir, EVENTS_FILE), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const events = [];
      for (const line of text.split('\n')) { if (!line) continue; try { events.push(JSON.parse(line)); } catch { /* a torn last line */ } }
      return { total: events.length, events: filterEvents(events, options) };
    },
    async readVisits({ since = '' } = {}) {
      try { return JSON.parse(await fs.readFile(path.join(dataDir, VISITS_FILE), 'utf8')).filter(v => v.lastAt >= since); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    },
    async firstVisitAt() { return (await this.readVisits()).reduce((min, v) => !min || v.startedAt < min ? v.startedAt : min, ''); },
    async writeVisits(visits) { await fs.mkdir(dataDir, { recursive: true }); await fs.writeFile(path.join(dataDir, VISITS_FILE), JSON.stringify(visits), { mode: 0o600 }); },
    async saveVisit(visit) { await this.writeVisits([...(await this.readVisits()).filter(v => v.id !== visit.id), visit]); },
    async deleteVisitsBefore(iso) { const all = await this.readVisits(), kept = all.filter(v => v.lastAt >= iso); if (kept.length !== all.length) await this.writeVisits(kept); },
    async close() {},
  };
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS radar_documents (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  imported_from text
);
ALTER TABLE radar_documents ADD COLUMN IF NOT EXISTS rev bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS radar_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL,
  event jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS radar_events_by ON radar_events ((event->>'by'));
CREATE INDEX IF NOT EXISTS radar_events_ref ON radar_events ((event->>'id'));
-- Sign-ins survive a deploy. Only a SHA-256 of the cookie is kept, never the cookie itself.
CREATE TABLE IF NOT EXISTS radar_sessions (
  token_hash text PRIMARY KEY,
  data jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS radar_visits (
  id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  last_at timestamptz NOT NULL,
  visit jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS radar_visits_last_at ON radar_visits (last_at);
-- Append only: the radar's own database user cannot change or remove a line once written.
CREATE OR REPLACE FUNCTION radar_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'radar_events is append-only'; END $$;
DROP TRIGGER IF EXISTS radar_events_no_change ON radar_events;
CREATE TRIGGER radar_events_no_change BEFORE UPDATE OR DELETE ON radar_events FOR EACH ROW EXECUTE FUNCTION radar_events_append_only()`;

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
  // The revision each document had when this process last read or wrote it. A write names it and succeeds only if
  // no other process (the old instance during a deploy, a second replica) wrote in between (review item 13).
  const revs = new Map();
  const conflict = key => Object.assign(new Error('تغيّرت البيانات من جهة أخرى أثناء الحفظ.'), { status: 409, code: 'STORE_CONFLICT', key });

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
        let row = (await pool.query('SELECT value::text AS raw, rev FROM radar_documents WHERE key = $1', [key])).rows[0];
        if (!row) {
          await importFile(key);
          row = (await pool.query('SELECT value::text AS raw, rev FROM radar_documents WHERE key = $1', [key])).rows[0];
        }
        const raw = row ? row.raw : null;
        revs.set(key, row ? Number(row.rev) : null);
        if (raw !== null) cache.set(key, { raw, at: Date.now() });
        return raw;
      } catch (error) { throw unavailable(error, 'read'); }
    },
    /** force: overwrite whatever is there (a restore, or the monitor after it re-read); otherwise compare the revision. */
    async writeRaw(key, raw, { force = false } = {}) {
      let result;
      try {
        await init();
        const known = revs.has(key) ? revs.get(key) : undefined;
        if (force || known === undefined) {
          result = await pool.query(
            `INSERT INTO radar_documents (key, value) VALUES ($1, $2::jsonb)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, rev = radar_documents.rev + 1, updated_at = now() RETURNING rev`, [key, raw]);
        } else if (known === null) {
          result = await pool.query(`INSERT INTO radar_documents (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING RETURNING rev`, [key, raw]);
        } else {
          result = await pool.query(`UPDATE radar_documents SET value = $2::jsonb, rev = rev + 1, updated_at = now() WHERE key = $1 AND rev = $3 RETURNING rev`, [key, raw, known]);
        }
      } catch (error) { cache.delete(key); revs.delete(key); throw unavailable(error, 'write'); }
      if (!result.rowCount) {
        cache.delete(key); revs.delete(key);
        log.warn('store_conflict', { key });
        throw conflict(key);
      }
      revs.set(key, Number(result.rows[0].rev));
      cache.set(key, { raw, at: Date.now() });
    },
    /** Runs fn only if no other process holds the named lock (Postgres advisory lock); returns undefined otherwise. */
    async withLock(name, fn) {
      await init();
      const client = await pool.connect();
      try {
        const got = (await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [name])).rows[0].ok;
        if (!got) return undefined;
        try { return await fn(); } finally { await client.query('SELECT pg_advisory_unlock(hashtext($1))', [name]).catch(() => {}); }
      } finally { client.release(); }
    },
    async appendEvents(events) {
      if (!events.length) return;
      try {
        await init();
        await pool.query(`INSERT INTO radar_events (at, event) SELECT (e->>'at')::timestamptz, e FROM jsonb_array_elements($1::jsonb) AS e`, [JSON.stringify(events)]);
      } catch (error) { throw unavailable(error, 'write'); }
    },
    async readEvents({ limit = 500, by = '', ref = '', type = '' } = {}) {
      try {
        await init();
        const where = [], params = [];
        if (by) { params.push(by); where.push(`event->>'by' = $${params.length}`); }
        if (ref) { params.push(String(ref)); where.push(`event->>'id' = $${params.length}`); }
        if (type) { params.push(type); where.push(`event->>'type' = $${params.length}`); }
        const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
        params.push(Math.max(1, Math.min(10000, Number(limit) || 500)));
        const rows = (await pool.query(`SELECT event FROM radar_events ${w} ORDER BY id DESC LIMIT $${params.length}`, params)).rows;
        const total = Number((await pool.query('SELECT count(*) AS n FROM radar_events')).rows[0].n);
        return { total, events: rows.map(r => r.event) };
      } catch (error) { throw unavailable(error, 'read'); }
    },
    async loadSessions() {
      await init();
      await pool.query('DELETE FROM radar_sessions WHERE expires_at < now()');
      return (await pool.query('SELECT token_hash, data, expires_at FROM radar_sessions')).rows
        .map(r => ({ key: r.token_hash, data: r.data, expiresAt: new Date(r.expires_at).getTime() }));
    },
    async saveSession(key, data, expiresAt) {
      await init();
      await pool.query(`INSERT INTO radar_sessions (token_hash, data, expires_at) VALUES ($1, $2::jsonb, to_timestamp($3 / 1000.0))
        ON CONFLICT (token_hash) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`, [key, JSON.stringify(data), expiresAt]);
    },
    async deleteSession(key) { await init(); await pool.query('DELETE FROM radar_sessions WHERE token_hash = $1', [key]); },
    async readVisits({ since = '' } = {}) {
      try {
        await init();
        return (await pool.query('SELECT visit FROM radar_visits WHERE last_at >= $1 ORDER BY started_at DESC', [since || '1970-01-01'])).rows.map(r => r.visit);
      } catch (error) { throw unavailable(error, 'read'); }
    },
    async firstVisitAt() {
      try { await init(); return (await pool.query('SELECT min(started_at) AS at FROM radar_visits')).rows[0].at?.toISOString() || ''; }
      catch (error) { throw unavailable(error, 'read'); }
    },
    async saveVisit(visit) {
      await init();
      await pool.query(`INSERT INTO radar_visits (id, started_at, last_at, visit) VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (id) DO UPDATE SET last_at = EXCLUDED.last_at, visit = EXCLUDED.visit`, [visit.id, visit.startedAt, visit.lastAt, JSON.stringify(visit)]);
    },
    async deleteVisitsBefore(iso) { await init(); await pool.query('DELETE FROM radar_visits WHERE last_at < $1', [iso]); },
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

module.exports = { store, createStore, FILES, EVENTS_FILE, unavailable, filterEvents };
