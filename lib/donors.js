'use strict';
// Loads the association's donor directory file. The repository ships no donor
// data; the file is optional. Resolution order (first existing file wins):
//   1. DONORS_FILE (explicit path)
//   2. <app root>/donors.json (current deployments keep using it unchanged)
//   3. <DATA_DIR>/donors.json (lets the team keep the file on the persistent volume)
const fs = require('node:fs/promises');
const path = require('node:path');
const log = require('./log');

const ROOT = path.join(__dirname, '..');

function candidates(dataDir) {
  return [process.env.DONORS_FILE, path.join(ROOT, 'donors.json'), dataDir && path.join(dataDir, 'donors.json')].filter(Boolean);
}

let lastWarning = '';
function warnOnce(key, fields) {
  if (lastWarning === key) return;
  lastWarning = key;
  log.warn('donors_file_issue', fields);
}

/** Returns valid donor records only. Records without a positive integer id or name are skipped (and logged once). */
async function readDonors(dataDir = process.env.DATA_DIR || path.join(ROOT, '.monitor-data')) {
  for (const file of candidates(dataDir)) {
    let raw;
    try { raw = await fs.readFile(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    let records;
    try { records = JSON.parse(raw); }
    catch { const error = new Error('ملف الجهات donors.json ليس JSON صالحًا.'); error.status = 500; throw error; }
    if (!Array.isArray(records)) { warnOnce(`${file}|notarray`, { file: path.basename(file), reason: 'not-an-array' }); return []; }
    const seen = new Set(), valid = [];
    let skipped = 0, duplicateIds = 0;
    for (const record of records) {
      const id = Number(record?.id);
      if (!record || typeof record !== 'object' || !Number.isInteger(id) || id < 1 || !String(record['الجهة'] || '').trim()) { skipped++; continue; }
      if (seen.has(id)) { duplicateIds++; continue; }
      seen.add(id);
      valid.push({ ...record, id });
    }
    if (skipped || duplicateIds) warnOnce(`${file}|${skipped}|${duplicateIds}`, { file: path.basename(file), skipped, duplicateIds });
    return valid;
  }
  return [];
}

module.exports = { readDonors };
