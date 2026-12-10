'use strict';
// The funder directory the team uploads («دليل الجهات المانحة»): reading the workbook, matching rows to
// funders the radar already knows, an explainable first relevance estimate, and the monitoring tiers.
//
// Rules the code keeps:
// - Every directory value is kept exactly as written in the file (trimmed only). Nothing is guessed:
//   no city, deadline, amount or eligibility is derived; the only derived values are the website URL
//   (when it can be read unambiguously from the cell) and the two tags, both labelled as such.
// - Existing funders are never deleted or overwritten. A row that matches one is attached to it.
// - Re-importing the same file changes nothing; a newer file updates the directory fields only
//   (team edits live in db.donorUpdates and always win).
const crypto = require('node:crypto');
const { readWorkbook } = require('./xlsx');
const { normalizeName, urlHost, latinDigits } = require('./core');

const SHEET = 'قاعدة البيانات';
const COLUMNS = ['م', 'المدينة', 'المنطقة', 'اسم الجهة', 'النوع', 'تدعم الجمعيات؟', 'مجالات الدعم', 'قيد النطاق الجغرافي', 'الهاتف', 'الموقع الإلكتروني', 'البريد الإلكتروني', 'حساب التواصل', 'العنوان', 'منطقة تقريبية من مفتاح الهاتف', 'المصدر'];
const PROVENANCE = 'دليل الجهات المانحة (ملف الفريق)';
const UNVERIFIED = 'غير متحقق';
const TYPO_NOTE = 'في الأدلة الأصلية أخطاء طباعية في بعض الأرقام والإيميلات؛ تأكد منها قبل التواصل.';
const DAY = 86400000;
const WEEK = 7 * DAY;
const DEFAULT_BATCH = 25;
const IMPORT_LOG_LIMIT = 20;
const HISTORY_LIMIT = 10;

const clean = value => String(value ?? '').trim();
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

// ---------------------------------------------------------------- reading the workbook

/**
 * Reads the directory rows from the workbook buffer: sheet «قاعدة البيانات», header row found by its
 * «اسم الجهة» cell. Returns { rows:[{rowNumber, fields}], blank, fileHash, missingColumns }.
 */
function parseDirectory(buffer) {
  const workbook = readWorkbook(buffer);
  const all = workbook.rows(SHEET);
  if (!all) throw Object.assign(new Error(`لم نجد ورقة «${SHEET}» في الملف. ارفع ملف دليل الجهات كما وصل من الفريق.`), { status: 400 });
  const headerIndex = all.slice(0, 30).findIndex(row => (row || []).some(cell => clean(cell) === 'اسم الجهة'));
  if (headerIndex < 0) throw Object.assign(new Error('لم نجد صف العناوين (عمود «اسم الجهة») في ورقة قاعدة البيانات.'), { status: 400 });
  const header = all[headerIndex].map(clean);
  const missingColumns = COLUMNS.filter(name => !header.includes(name));
  if (missingColumns.includes('اسم الجهة')) throw Object.assign(new Error('عمود «اسم الجهة» غير موجود.'), { status: 400 });
  const rows = [];
  let blank = 0;
  for (let i = headerIndex + 1; i < all.length; i++) {
    const row = all[i] || [];
    if (!row.some(cell => clean(cell))) { blank++; continue; }
    const fields = {};
    for (const name of COLUMNS) { const at = header.indexOf(name); fields[name] = at < 0 ? '' : clean(row[at]); }
    rows.push({ rowNumber: i + 1, fields });
  }
  return { rows, blank, fileHash: sha(buffer), missingColumns, sheet: SHEET };
}

// ---------------------------------------------------------------- websites

const SOCIAL_HOSTS = /(^|\.)(twitter\.com|x\.com|facebook\.com|fb\.com|instagram\.com|linkedin\.com|youtube\.com|youtu\.be|snapchat\.com|tiktok\.com|linktr\.ee|wa\.me|whatsapp\.com|t\.me|telegram\.me)$/i;
// Hosts shared by many entities (platforms, directories, hosting): never evidence that two records are the same funder.
const SHARED_HOSTS = /(^|\.)(google\.com|sites\.google\.com|forms\.gle|goo\.gl|bit\.ly|wordpress\.com|blogspot\.com|wixsite\.com|ncnp\.gov\.sa|dalel-manhin\.com)$/i;
const URL_TOKEN = /https?:\/\/[^\s،,;؛()<>"'​-‏]+/gi;
const BARE_TOKEN = /(?<![@\w.\/-])(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(?:\/[^\s،,;؛()<>"'​-‏]*)?(?![@\w])/gi;

function siteKey(url) {
  try { const u = new URL(url); return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`; } catch { return ''; }
}

/**
 * Reads the website cell. status:
 *  ok        – the cell is exactly one web address
 *  extracted – one address read from extra text, or a bare domain given https:// (note says which)
 *  social    – the address is a social-media page (not crawled)
 *  needs-fix – no address can be read unambiguously («رابط يحتاج تصحيحًا»)
 *  none      – empty cell
 * crawl is true only for ok/extracted.
 */
function extractWebsite(raw) {
  const value = clean(raw);
  if (!value) return { raw: '', url: '', status: 'none', crawl: false, note: '' };
  let candidates = (value.match(URL_TOKEN) || []).map(item => item.replace(/[.)\]]+$/, ''));
  let addedScheme = false;
  if (!candidates.length) {
    candidates = (value.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ').match(BARE_TOKEN) || []).map(item => `https://${item.replace(/[.)\]]+$/, '')}`);
    addedScheme = candidates.length > 0;
  }
  const valid = [];
  for (const candidate of candidates) {
    let url;
    try { url = new URL(candidate); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || !/\.[a-z]{2,}$/i.test(url.hostname)) continue;
    if (!valid.some(item => siteKey(item) === siteKey(url.href))) valid.push(url.href);
  }
  if (!valid.length) return { raw: value, url: '', status: 'needs-fix', crawl: false, note: 'رابط يحتاج تصحيحًا: لا يوجد عنوان موقع صالح في الخانة.' };
  const hosts = new Set(valid.map(urlHost));
  if (hosts.size > 1) return { raw: value, url: '', status: 'needs-fix', crawl: false, note: `رابط يحتاج تصحيحًا: الخانة فيها أكثر من موقع (${[...hosts].join('، ')}).` };
  const url = valid[0];
  if (SOCIAL_HOSTS.test(urlHost(url))) return { raw: value, url, status: 'social', crawl: false, note: 'حساب تواصل اجتماعي وليس موقعًا؛ لا يُفحص آليًا.' };
  const exact = /^https?:\/\/\S+$/i.test(value) && candidates.length === 1;
  if (exact) return { raw: value, url, status: 'ok', crawl: true, note: '' };
  const notes = [];
  if (addedScheme) notes.push('أُضيف https:// إلى العنوان كما ورد');
  if (value.replace(/https?:\/\/\S+/gi, '').replace(/[\s;؛،,]/g, '') && !addedScheme) notes.push('قُرئ العنوان من نص فيه إضافات');
  if (valid.length > 1 || candidates.length > 1) notes.push('تكرر العنوان نفسه في الخانة؛ استُخدم الأول');
  if (addedScheme && value.replace(BARE_TOKEN, '').trim()) notes.push('في الخانة نص إضافي');
  return { raw: value, url, status: 'extracted', crawl: true, note: `${notes.join('؛ ')}.` };
}

// ---------------------------------------------------------------- relevance and tags

// Owner decision (8 Dec 2026): every funder in the directory is relevant to Qalbi («ملائمة»); there is no ranking.
// The team can change it per funder in the existing «ملاءمة قلبي» field. Two informational tags are read from the
// directory's own words only: «مجال صحي» and «تدعم الجمعيات».
const RELEVANT = 'ملائمة';
const LETTER = '\\p{L}';
const HEALTH = new RegExp(`(?<![${LETTER}])(?:و|ب|ل|ال|وال|بال|لل)?(?:صح(?:ة|ه|ي|ية|يه)|طب(?:ي|ية|يه)?|علاج(?:ي|ية)?|مرض|مرضى|مريض|مستشفى|مستشفيات|أدوية|ادوية|دواء|سرطان|قلب|كلى|غسيل\\s+الكلى)(?![${LETTER}])`, 'u');

function quote(value, max = 90) { const textValue = clean(value).replace(/\s+/g, ' '); return `«${textValue.length > max ? `${textValue.slice(0, max - 1)}…` : textValue}»`; }
function segmentsOf(value) { return clean(value).split(/\s+\/\s+|[،,؛;]\s*|\s+-\s+/).map(item => item.trim()).filter(Boolean); }

/**
 * Informational tags from the directory fields. health: the «مجالات الدعم» segment that mentions health, medicine,
 * patients or treatment (quoted); supportsCharities: the «تدعم الجمعيات؟» text as written. No ranking.
 */
function directoryTags(fields = {}) {
  const areas = clean(fields['مجالات الدعم']);
  const segment = segmentsOf(areas).find(item => HEALTH.test(item)) || (HEALTH.test(areas) ? areas : '');
  return {
    health: segment ? { label: 'مجال صحي', source: `من الدليل: مجالات الدعم ${quote(segment, 80)}` } : null,
    supportsCharities: clean(fields['تدعم الجمعيات؟']) ? { label: 'تدعم الجمعيات', source: `من الدليل: ${quote(fields['تدعم الجمعيات؟'], 80)}` } : null,
  };
}
function tagsForRecords(records = []) {
  const all = records.map(record => directoryTags(record.fields || {}));
  return { health: all.find(tag => tag.health)?.health || null, supportsCharities: all.find(tag => tag.supportsCharities)?.supportsCharities || null };
}

// ---------------------------------------------------------------- matching and import

const compactName = value => normalizeName(value).replace(/\s+/g, '');
function recordKey(fields) { return `${compactName(fields['اسم الجهة'])}|${normalizeName(fields['المدينة'])}`; }
function fieldsHash(fields) { return sha(JSON.stringify(COLUMNS.map(name => fields[name] ?? ''))).slice(0, 24); }

function levenshtein(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, current[j]);
    }
    if (best > max) return max + 1;
    previous = current;
  }
  return previous[b.length];
}

function allDonors(db, fixedDonors) {
  return [...fixedDonors, ...(db.customDonors || [])].map(item => ({ ...item, ...(db.donorUpdates?.[String(item.id)] || {}) }));
}
function directoryOf(db) {
  const value = db.funderDirectory && typeof db.funderDirectory === 'object' && !Array.isArray(db.funderDirectory) ? db.funderDirectory : {};
  // Other keys (the website studies) are kept as they are.
  return { ...value, records: value.records && typeof value.records === 'object' ? value.records : {}, imports: Array.isArray(value.imports) ? value.imports : [] };
}

/**
 * Works out what importing the parsed rows would do, without changing db.
 * Each item: { key, rowNumber, name, action, donorId?, matchedName?, matchBy?, reason?, website, fields }.
 * action: new | same-name (another row of the same funder in this file) | matched (an existing funder) |
 *         unchanged | updated | skipped.
 */
function planImport(db, { fixedDonors = [], parsed }) {
  const donors = allDonors(db, fixedDonors);
  const { records } = directoryOf(db);
  const byName = new Map();
  for (const donor of donors) { const key = compactName(donor['الجهة']); if (key && !byName.has(key)) byName.set(key, donor); }
  const hostsInFile = new Map();
  for (const row of parsed.rows) { const host = urlHost(extractWebsite(row.fields['الموقع الإلكتروني']).url); if (host) hostsInFile.set(host, (hostsInFile.get(host) || 0) + 1); }
  const byHost = new Map();
  for (const donor of donors) {
    if (donor.directoryKey) continue;
    for (const host of new Set([donor['رابط الموقع الرسمي'], donor['رابط مصدر الرصد']].map(urlHost).filter(Boolean))) byHost.set(host, [...(byHost.get(host) || []), donor]);
  }
  const teamNames = donors.filter(donor => !donor.directoryKey).map(donor => ({ donor, key: compactName(donor['الجهة']) })).filter(item => item.key.length > 6);
  const plannedNew = new Map(), seenKeys = new Set(), items = [];
  for (const { rowNumber, fields } of parsed.rows) {
    const name = fields['اسم الجهة'];
    const website = extractWebsite(fields['الموقع الإلكتروني']);
    const base = { rowNumber, name, serial: fields['م'], website, fields };
    if (!name) { items.push({ ...base, action: 'skipped', reason: 'الصف بلا اسم جهة' }); continue; }
    let key = recordKey(fields);
    if (seenKeys.has(key)) key = `${key}|${fields['م'] || rowNumber}`;
    if (seenKeys.has(key)) { items.push({ ...base, key, action: 'skipped', reason: 'صف مكرر بالاسم والمدينة والرقم نفسها' }); continue; }
    seenKeys.add(key);
    const hash = fieldsHash(fields);
    const previous = records[key];
    if (previous) {
      items.push({ ...base, key, hash, donorId: previous.donorId, action: previous.fieldsHash === hash ? 'unchanged' : 'updated', changed: previous.fieldsHash === hash ? [] : COLUMNS.filter(column => (previous.fields?.[column] ?? '') !== (fields[column] ?? '')) });
      continue;
    }
    const nameKey = compactName(name);
    const sameName = byName.get(nameKey);
    if (sameName) {
      items.push({ ...base, key, hash, action: sameName.directoryKey ? 'same-name' : 'matched', donorId: sameName.id, matchedName: sameName['الجهة'], matchBy: 'name' });
      continue;
    }
    if (plannedNew.has(nameKey)) { items.push({ ...base, key, hash, action: 'same-name', newRef: plannedNew.get(nameKey), matchBy: 'name' }); continue; }
    const host = website.crawl ? urlHost(website.url) : '';
    const hostMatches = host && !SHARED_HOSTS.test(host) && hostsInFile.get(host) === 1 ? byHost.get(host) || [] : [];
    if (hostMatches.length === 1) {
      items.push({ ...base, key, hash, action: 'matched', donorId: hostMatches[0].id, matchedName: hostMatches[0]['الجهة'], matchBy: 'site' });
      continue;
    }
    const similar = teamNames.find(item => levenshtein(item.key, nameKey, 2) <= 2);
    plannedNew.set(nameKey, key);
    items.push({ ...base, key, hash, action: 'new', ...(similar ? { similarTo: { id: similar.donor.id, name: similar.donor['الجهة'] } } : {}) });
  }
  const count = action => items.filter(item => item.action === action).length;
  const summary = {
    rows: parsed.rows.length, newFunders: count('new'), sameName: count('same-name'), matched: count('matched'),
    unchanged: count('unchanged'), updated: count('updated'), skipped: count('skipped'),
    websites: parsed.rows.filter(row => clean(row.fields['الموقع الإلكتروني'])).length,
    crawlable: items.filter(item => item.action !== 'skipped' && item.website.crawl).length,
    urlNeedsFix: items.filter(item => item.website.status === 'needs-fix').length,
    urlExtracted: items.filter(item => item.website.status === 'extracted').length,
    socialOnly: items.filter(item => item.action !== 'skipped' && !item.website.crawl && (item.website.status === 'social' || clean(item.fields['حساب التواصل']))).length,
    similar: items.filter(item => item.similarTo).length,
  };
  return { items, summary, fileHash: parsed.fileHash };
}

function provenanceText(fields) { return `${PROVENANCE}${fields['المصدر'] ? ` — المصدر كما ورد: «${fields['المصدر']}»` : ''}`; }

/** Base fields of a funder created from the directory (team edits are kept separately in donorUpdates). */
function donorBase(fields, website) {
  return {
    'الجهة': fields['اسم الجهة'], 'التصنيف': fields['النوع'], 'المدينة': fields['المدينة'], 'المنطقة': fields['المنطقة'],
    'مجالات الدعم': fields['مجالات الدعم'], 'النطاق الجغرافي': fields['قيد النطاق الجغرافي'],
    'رابط الموقع الرسمي': website.crawl ? website.url : '', 'طريقة الرصد': website.crawl ? 'آلي' : '',
    'المصدر/التحقق': provenanceText(fields),
  };
}

/** Applies a plan made by planImport to db. Returns { changed, counts, createdIds }. */
function applyImport(db, plan, { fileName = '', now = new Date().toISOString(), fixedDonors = [] } = {}) {
  db.funderDirectory = directoryOf(db);
  db.customDonors = Array.isArray(db.customDonors) ? db.customDonors : [];
  const { records } = db.funderDirectory;
  let nextId = Math.max(31, ...allDonors(db, fixedDonors).map(item => Number(item.id) || 0)) + 1;
  const createdByKey = new Map(), createdIds = [];
  const counts = { created: 0, attached: 0, updated: 0, unchanged: 0, skipped: 0 };
  const recordFor = (item, donorId, link) => ({
    key: item.key, serial: item.serial, fields: item.fields, fieldsHash: item.hash, website: item.website,
    provenance: PROVENANCE, originalSource: item.fields['المصدر'], status: UNVERIFIED,
    donorId, link, ...(item.matchedName ? { matchedName: item.matchedName } : {}),
    firstImportedAt: now, updatedAt: now, history: [],
  });
  for (const item of plan.items) {
    if (item.action === 'skipped') { counts.skipped++; continue; }
    if (item.action === 'unchanged') { counts.unchanged++; continue; }
    if (item.action === 'updated') {
      const record = records[item.key];
      record.history = [{ at: now, changed: item.changed }, ...(record.history || [])].slice(0, HISTORY_LIMIT);
      Object.assign(record, { serial: item.serial, fields: item.fields, fieldsHash: item.hash, website: item.website, originalSource: item.fields['المصدر'], updatedAt: now });
      if (record.link === 'created') {
        const donor = db.customDonors.find(entry => String(entry.id) === String(record.donorId) && entry.directoryKey === record.key);
        if (donor) Object.assign(donor, donorBase(item.fields, item.website), { directoryUpdatedAt: now });
      }
      counts.updated++;
      continue;
    }
    if (item.action === 'new') {
      const id = nextId++;
      db.customDonors.push({
        id, ...donorBase(item.fields, item.website),
        'ملاءمة قلبي': RELEVANT, 'الحالة': 'بحث وتحقق', 'حالة التقديم': 'غير موثق في ملف المتابعة', 'نافذة مفتوحة الآن؟': 'غير محدد', 'الأولوية': 'ج', 'آخر تحقق': '',
        directoryKey: item.key, source: 'funder-directory', createdAt: now,
      });
      records[item.key] = recordFor(item, id, 'created');
      createdByKey.set(item.key, id); createdIds.push(id); counts.created++;
      continue;
    }
    const donorId = item.action === 'same-name' && item.newRef ? createdByKey.get(item.newRef) : item.donorId;
    records[item.key] = recordFor(item, donorId, item.action === 'matched' ? (item.matchBy === 'site' ? 'matched-site' : 'matched-name') : 'same-name');
    counts.attached++;
  }
  const changed = counts.created + counts.attached + counts.updated > 0;
  if (changed) db.funderDirectory.imports = [{ at: now, fileName: clean(fileName).slice(0, 160), fileHash: plan.fileHash, rows: plan.summary.rows, ...counts }, ...db.funderDirectory.imports].slice(0, IMPORT_LOG_LIMIT);
  return { changed, counts, createdIds };
}

// ---------------------------------------------------------------- reading back

/** Directory records grouped by funder id. */
function recordsByDonor(db) {
  const out = new Map();
  // A merged funder's records belong to the funder it was merged into.
  const target = id => { let at = id; for (let i = 0; i < 5 && db.donorUpdates?.[at]?.mergedInto; i++) at = String(db.donorUpdates[at].mergedInto); return at; };
  for (const record of Object.values(directoryOf(db).records)) {
    const id = target(String(record.donorId ?? ''));
    if (!id) continue;
    out.set(id, [...(out.get(id) || []), record]);
  }
  return out;
}

// Monitoring: every directory funder with a valid website is checked at least weekly; funders tagged «مجال صحي»
// on the monitor's normal cycle. Runs take bounded batches, the most overdue first.
const TIERS = ['health', 'weekly'];
function tierFor(records = []) { return tagsForRecords(records).health ? 'health' : 'weekly'; }
function tierIntervalMs(tier, cycleMs) { return tier === 'health' ? Math.min(cycleMs, WEEK) : WEEK; }

/**
 * Picks the directory sources due for a check this run, at most `batch` of them: never-checked first
 * («مجال صحي» before the others), then the most overdue relative to its interval.
 * sources: [{id, tier}]; stateSources: {id: {lastAttemptAt}}.
 */
function selectDirectoryBatch(sources, stateSources = {}, { now = Date.now(), cycleMs = DAY, batch = DEFAULT_BATCH } = {}) {
  const due = [];
  for (const source of sources) {
    const interval = tierIntervalMs(source.tier, cycleMs), slack = Math.min(interval / 4, 3600000);
    const last = Date.parse(stateSources[source.id]?.lastAttemptAt || '');
    if (Number.isFinite(last) && now - last < interval - slack) continue;
    due.push({ id: source.id, never: !Number.isFinite(last), rank: source.tier === 'health' ? 0 : 1, overdue: Number.isFinite(last) ? (now - last) / interval : Infinity });
  }
  due.sort((a, b) => (b.never - a.never) || (a.never ? a.rank - b.rank : b.overdue - a.overdue || a.rank - b.rank));
  return due.slice(0, Math.max(0, batch)).map(item => item.id);
}
function nextDueAt(tier, lastAttemptAt, cycleMs) {
  const last = Date.parse(lastAttemptAt || '');
  return Number.isFinite(last) ? new Date(last + tierIntervalMs(tier, cycleMs)).toISOString() : null;
}
/** How many directory checks fit in a week: one batch per directory run and per full cycle. */
function weeklyCapacity({ batch = DEFAULT_BATCH, cycleMs = DAY, tickMs = 3 * 3600000 } = {}) {
  return Math.floor(batch * (WEEK / tickMs + WEEK / cycleMs));
}

/** Phone numbers in a directory phone cell that can be dialled (fax numbers excluded). Display text stays verbatim. */
function phoneNumbers(value) {
  const out = [];
  for (const part of clean(value).split(/\s*[؛;،,]\s*|\s+(?=فاكس)/)) {
    if (/فاكس|fax/i.test(part)) continue;
    for (const token of latinDigits(part).match(/\+?[\d()][\d\s()\/-]{5,}\d/g) || []) {
      let digits = token.replace(/[^\d+]/g, '');
      if (digits.replace(/\D/g, '').length >= 7 && digits.replace(/\D/g, '').length <= 14) out.push(digits);
    }
  }
  return [...new Set(out)];
}
function emailAddresses(value) {
  return [...new Set((clean(value).replace(/[​-‏]/g, '').match(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi) || []))];
}

module.exports = {
  levenshtein,
  SHEET, COLUMNS, PROVENANCE, UNVERIFIED, TYPO_NOTE, RELEVANT, TIERS, DEFAULT_BATCH,
  parseDirectory, extractWebsite, directoryTags, tagsForRecords, planImport, applyImport, recordKey,
  recordsByDonor, tierFor, tierIntervalMs, selectDirectoryBatch, nextDueAt, weeklyCapacity,
  phoneNumbers, emailAddresses, directoryOf,
};
