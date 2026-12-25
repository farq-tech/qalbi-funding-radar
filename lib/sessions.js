'use strict';
// Signed-in sessions: kept in memory for speed and in the store so a deploy does not sign the team out.
// The store holds a SHA-256 of the cookie only; a database copy cannot be used to sign in.
const crypto = require('node:crypto');
const log = require('./log');

const SAVE_EVERY_MS = 60 * 60 * 1000; // the sliding expiry is written back at most hourly

function createSessions({ store, ttlMs }) {
  const map = new Map();
  const hash = token => crypto.createHash('sha256').update(String(token)).digest('hex');
  const persist = (key, item) => store().saveSession(key, { ...item, savedAt: undefined, expiresAt: undefined }, item.expiresAt)
    .catch(error => log.error('session_save_failed', { error }));
  return {
    async load() {
      try {
        for (const s of await store().loadSessions()) if (s.expiresAt > Date.now()) map.set(s.key, { ...s.data, expiresAt: s.expiresAt, savedAt: Date.now() });
        log.info('sessions_loaded', { count: map.size });
      } catch (error) { log.error('sessions_load_failed', { error }); }
    },
    get(token) {
      const key = hash(token), item = map.get(key);
      if (!item) return null;
      if (item.expiresAt < Date.now()) { this.delete(token); return null; }
      item.expiresAt = Date.now() + ttlMs;
      if (Date.now() - item.savedAt > SAVE_EVERY_MS) { item.savedAt = Date.now(); persist(key, item); }
      return item;
    },
    set(token, data) {
      const key = hash(token), item = { ...data, expiresAt: data.expiresAt || Date.now() + ttlMs, savedAt: Date.now() };
      map.set(key, item);
      return persist(key, item);
    },
    delete(token) {
      const key = hash(token);
      map.delete(key);
      store().deleteSession(key).catch(error => log.error('session_delete_failed', { error }));
    },
  };
}
module.exports = { createSessions };
