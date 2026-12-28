'use strict';
// «دراسة الموقع الرسمي»: a per-funder study of each directory funder's official website, delivered as JSON Lines
// (one object per funder) or a merged JSON array, keyed by the directory number («م» → "no") and the funder's name.
// The study is kept beside the directory record, never written into the funder's own fields: its facts are shown
// as "from the official site on <checked_at>, needs team confirmation" until a team member verifies the funder.

const crypto = require('crypto');
const { normalizeName, urlHost } = require('./core');
const directory = require('./directory');

const STUDY_LABEL = 'دراسة الموقع الرسمي';
const NOT_STATED = 'غير معلن';
const IMPORT_LOG_LIMIT = 20;
const HISTORY_LIMIT = 10;
const TEXT_MAX = 4000;
const LIST_MAX = 60;
const SITE_STATUSES = ['ok', 'unreachable', 'parked', 'redirected-to-other', 'not-official', 'no-relevant-content'];
const YES_NO = ['yes', 'no', 'unclear'];
const CHANNELS = ['portal', 'email', 'form', 'letter', 'invitation-only', 'closed'];
const CONFIDENCE = ['high', 'medium', 'low'];
const APPLICATION_STATUSES = ['open', 'seasonal', 'closed', 'not-stated'];
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|twitter\.com|x\.com|instagram\.com|linkedin\.com|youtube\.com|youtu\.be|snapchat\.com|tiktok\.com|t\.me|wa\.me|whatsapp\.com|linktr\.ee)$/i;

const clean = value => String(value ?? '').trim();
const compactName = value => normalizeName(value).replace(/\s+/g, '');
const fail = message => Object.assign(new Error(message), { status: 400 });

function text(value, max = TEXT_MAX) { const out = clean(value); return out.length > max ? `${out.slice(0, max - 1)}…` : out; }
function webUrl(value) {
  const raw = clean(value);
  if (!raw) return null;
  try { const url = new URL(raw); return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.href : null; } catch { return null; }
}
function list(value, map = item => text(item, 1000)) {
  const items = Array.isArray(value) ? value : clean(value) ? [value] : [];
  return items.map(map).filter(Boolean).slice(0, LIST_MAX);
}
function oneOf(value, allowed, fallback) { const v = clean(value).toLowerCase(); return allowed.includes(v) ? v : fallback; }
function validDay(value) {
  const v = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : '';
}

/** One study object, trimmed and checked. Values stay as written; only URLs and enumerations are validated. */
function normalizeStudy(raw) {
  const contacts = raw.official_contacts && typeof raw.official_contacts === 'object' && !Array.isArray(raw.official_contacts) ? raw.official_contacts : {};
  const sourcesIn = list(raw.sources, item => clean(item));
  const sources = [...new Set(sourcesIn.map(webUrl).filter(Boolean))];
  const monitorRaw = webUrl(raw.monitor_url);
  // A verification pass (check_status ok) names the grants or CSR page its answers rest on (basis_url) and the
  // application page; with no monitor_url, that page is watched instead of the home page.
  const checkedPage = clean(raw.check_status) === 'ok' ? [webUrl(raw.basis_url), webUrl(raw.application_url), webUrl(raw.official_site)].find(u => u && !SOCIAL.test(urlHost(u)) && !/\.pdf(?:$|[?#])/i.test(u)) || null : null;
  const monitorUrl = monitorRaw && !SOCIAL.test(urlHost(monitorRaw)) ? monitorRaw : checkedPage;
  const channel = clean(raw.application_channel);
  return {
    no: clean(raw.no), name: text(raw.name, 300),
    officialSite: webUrl(raw.official_site), siteStatus: oneOf(raw.site_status, SITE_STATUSES, clean(raw.site_status) ? 'other' : ''),
    siteStatusRaw: text(raw.site_status, 100),
    officialName: text(raw.official_name, 300), entityType: text(raw.entity_type_on_site, 300),
    fundsWhat: text(raw.funds_what, 2000),
    health: oneOf(raw.health_support, YES_NO, 'unclear'), healthEvidence: text(raw.health_evidence, 1000),
    treatment: oneOf(raw.heart_or_treatment_support, YES_NO, 'unclear'), treatmentEvidence: text(raw.treatment_evidence, 1000),
    supportsCharities: oneOf(raw.supports_charities, YES_NO, 'unclear'),
    geographicScope: text(raw.geographic_scope, 1000),
    eligibility: list(raw.eligibility),
    channel: CHANNELS.includes(channel.toLowerCase()) ? channel.toLowerCase() : channel ? text(channel, 100) : NOT_STATED,
    applicationUrl: webUrl(raw.application_url), applicationNotes: text(raw.application_notes, 2000),
    cycle: text(raw.cycle_or_window, 1000), openNow: oneOf(raw.open_now, YES_NO, 'unclear'), deadline: text(raw.deadline, 500),
    grantSize: text(raw.grant_size, 500),
    requiredDocuments: list(raw.required_documents),
    contacts: { email: text(contacts.email, 300), phone: text(contacts.phone, 300), contactPage: webUrl(contacts.contact_page) },
    monitorUrl, monitorUrlRejected: Boolean(clean(raw.monitor_url)) && !monitorUrl,
    latestDatedItem: text(raw.latest_dated_item, 500),
    fit: text(raw.fit_for_qalbi, 1000), nextStep: text(raw.next_step, 1000),
    evidence: list(raw.evidence, item => text(item, 300)),
    sources, sourcesDropped: sourcesIn.length - sources.length,
    checkedAt: validDay(raw.checked_at), checkedAtRaw: text(raw.checked_at, 40),
    confidence: oneOf(raw.confidence, CONFIDENCE, ''),
    // The verification pass (2026-12-13 onward): Riyadh eligibility, a four-state application status, the page the
    // answers rest on, whether the official site could be checked at all, and any disagreement with the directory.
    ...(raw.check_status || raw.riyadh_ok || raw.application_status ? {
      riyadhOk: oneOf(raw.riyadh_ok, YES_NO, 'unclear'), riyadhEvidence: text(raw.riyadh_evidence, 1000),
      applicationStatus: oneOf(raw.application_status, APPLICATION_STATUSES, 'not-stated'),
      basisUrl: webUrl(raw.basis_url), checkStatus: oneOf(raw.check_status, ['ok', 'failed'], 'failed'),
      checkFailureReason: text(raw.check_failure_reason, 500), directoryConflict: text(raw.directory_conflict, 500),
    } : {}),
  };
}
const studyHash = study => crypto.createHash('sha256').update(JSON.stringify(study)).digest('hex').slice(0, 24);

/**
 * Reads uploaded study files: [{ name, text }]. A .json file (or text starting with «[») is a JSON array or a single
 * object; anything else is JSON Lines. Returns { entries:[{file, line, raw}], errors:[{file, line, reason}] }.
 */
function parseStudyFiles(files) {
  if (!Array.isArray(files) || !files.length) throw fail('اختر ملف دراسة واحدًا على الأقل (jsonl أو json).');
  const entries = [], errors = [];
  for (const file of files) {
    const name = text(file?.name, 160) || 'ملف', body = String(file?.text ?? '').replace(/^﻿/, '');
    if (!body.trim()) { errors.push({ file: name, line: 0, reason: 'الملف فارغ' }); continue; }
    const trimmed = body.trim();
    if (/\.json$/i.test(name) || trimmed.startsWith('[')) {
      let parsed;
      try { parsed = JSON.parse(trimmed); } catch { errors.push({ file: name, line: 0, reason: 'صيغة JSON غير صحيحة في الملف' }); continue; }
      const items = Array.isArray(parsed) ? parsed : [parsed];
      items.forEach((item, index) => item && typeof item === 'object' && !Array.isArray(item) ? entries.push({ file: name, line: index + 1, raw: item }) : errors.push({ file: name, line: index + 1, reason: 'العنصر ليس كائن JSON' }));
      continue;
    }
    body.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      try {
        const item = JSON.parse(line);
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('not an object');
        entries.push({ file: name, line: index + 1, raw: item });
      } catch { errors.push({ file: name, line: index + 1, reason: 'سطر ليس كائن JSON صالحًا' }); }
    });
  }
  return { entries, errors };
}

function studiesOf(db) {
  const value = db.funderDirectory && typeof db.funderDirectory === 'object' && !Array.isArray(db.funderDirectory) ? db.funderDirectory : {};
  return { studies: value.studies && typeof value.studies === 'object' && !Array.isArray(value.studies) ? value.studies : {}, studyImports: Array.isArray(value.studyImports) ? value.studyImports : [] };
}

/**
 * Works out what importing the parsed study entries would do, without changing db. Each entry is matched to one
 * directory record: by its number «م» when the name agrees (spacing and letter forms ignored), else by a name that
 * only one record has. Item actions: new | updated | unchanged | older | skipped.
 */
function planStudyImport(db, parsed) {
  const { records } = directory.directoryOf(db);
  const { studies } = studiesOf(db);
  const all = Object.values(records);
  const bySerial = new Map(), byName = new Map();
  for (const record of all) {
    const serial = clean(record.serial ?? record.fields?.['م']);
    if (serial) bySerial.set(serial, [...(bySerial.get(serial) || []), record]);
    const key = compactName(record.fields?.['اسم الجهة']);
    if (key) byName.set(key, [...(byName.get(key) || []), record]);
  }
  const items = parsed.errors.map(error => ({ file: error.file, line: error.line, name: '', action: 'skipped', reason: error.reason }));
  const chosen = new Map(), statedPage = new Map();
  for (const entry of parsed.entries) {
    const study = normalizeStudy(entry.raw);
    const base = { file: entry.file, line: entry.line, no: study.no, name: study.name };
    if (!study.name && !study.no) { items.push({ ...base, action: 'skipped', reason: 'بلا رقم الجهة (no) ولا اسمها' }); continue; }
    if (!study.checkedAt) { items.push({ ...base, action: 'skipped', reason: `تاريخ الدراسة (checked_at) مفقود أو غير صالح${study.checkedAtRaw ? `: «${study.checkedAtRaw}»` : ''}` }); continue; }
    const nameKey = compactName(study.name);
    const serialRecords = study.no ? bySerial.get(study.no) || [] : [];
    let record = serialRecords.find(item => compactName(item.fields?.['اسم الجهة']) === nameKey) || null, matchBy = 'number';
    if (!record && nameKey) {
      // The same number with a near-identical name (a letter or two apart, e.g. a spelling fixed from the site).
      const near = serialRecords.filter(item => directory.levenshtein(compactName(item.fields?.['اسم الجهة']), nameKey, 2) <= 2);
      if (near.length === 1 && nameKey.length >= 6) { record = near[0]; matchBy = 'number-similar-name'; }
    }
    if (!record && serialRecords.length && nameKey) {
      const names = serialRecords.map(item => `«${item.fields?.['اسم الجهة']}»`).join('، ');
      items.push({ ...base, action: 'skipped', reason: `الرقم ${study.no} في الدليل لجهة أخرى (${names})؛ لم تُلحق الدراسة` }); continue;
    }
    if (!record && serialRecords.length === 1 && !nameKey) record = serialRecords[0];
    if (!record && !serialRecords.length && nameKey) {
      const named = byName.get(nameKey) || [];
      if (named.length === 1) { record = named[0]; matchBy = 'name'; }
      else if (named.length > 1) { items.push({ ...base, action: 'skipped', reason: 'الاسم لأكثر من جهة في الدليل والرقم غير موجود؛ لم تُلحق الدراسة' }); continue; }
    }
    if (!record) { items.push({ ...base, action: 'skipped', reason: all.length ? 'لا توجد جهة بهذا الرقم والاسم في الدليل المستورد' : 'لم يُستورد دليل الجهات بعد' }); continue; }
    const stated = Boolean(webUrl(entry.raw.monitor_url)) && !SOCIAL.test(urlHost(webUrl(entry.raw.monitor_url)));
    const item = { ...base, key: record.key, donorId: record.donorId, directoryName: record.fields?.['اسم الجهة'], matchBy, study, stated, hash: studyHash(study) };
    if (stated && !(statedPage.get(record.key)?.checkedAt > study.checkedAt)) statedPage.set(record.key, { url: study.monitorUrl, checkedAt: study.checkedAt });
    const earlier = chosen.get(record.key);
    if (earlier) {
      const keepNew = item.study.checkedAt >= earlier.study.checkedAt;
      const dropped = keepNew ? earlier : item;
      items.push({ ...dropped, study: undefined, action: 'skipped', reason: 'دراسة أخرى للجهة نفسها في الملفات المرفوعة (أُخذت الأحدث)' });
      if (!keepNew) continue;
      items.splice(items.indexOf(earlier), 1);
    }
    chosen.set(record.key, item);
    items.push(item);
  }
  for (const [key, item] of chosen) {
    const previous = studies[key];
    // A later study that names no page to watch must not replace the news page an earlier one named with its own basis page.
    const page = statedPage.get(key)?.url || previous?.study.monitorUrl;
    if (page && !item.stated && page !== item.study.monitorUrl) { item.study = { ...item.study, monitorUrl: page }; item.hash = studyHash(item.study); }
    item.action = !previous ? 'new' : previous.hash === item.hash ? 'unchanged' : item.study.checkedAt < previous.study.checkedAt ? 'older' : 'updated';
    if (item.action === 'older') item.reason = `أقدم من الدراسة المحفوظة (${previous.study.checkedAt})`;
  }
  const count = action => items.filter(i => i.action === action).length;
  const kept = items.filter(i => ['new', 'updated', 'unchanged'].includes(i.action));
  const summary = {
    entries: parsed.entries.length, lineErrors: parsed.errors.length,
    newStudies: count('new'), updated: count('updated'), unchanged: count('unchanged'), older: count('older'), skipped: count('skipped'),
    matchedByName: kept.filter(i => i.matchBy === 'name').length, matchedSimilarName: kept.filter(i => i.matchBy === 'number-similar-name').length,
    funders: new Set(kept.map(i => String(i.donorId))).size,
    health: kept.filter(i => i.study.health === 'yes').length, treatment: kept.filter(i => i.study.treatment === 'yes').length,
    portal: kept.filter(i => i.study.channel === 'portal').length, openNow: kept.filter(i => i.study.openNow === 'yes').length,
    monitorUrls: kept.filter(i => i.study.monitorUrl).length, monitorUrlRejected: kept.filter(i => i.study.monitorUrlRejected).length,
    siteProblems: kept.filter(i => i.study.siteStatus && i.study.siteStatus !== 'ok').length,
  };
  return { items, summary };
}

/** Applies a plan from planStudyImport. Returns { changed, counts }. */
function applyStudyImport(db, plan, { fileNames = [], now = new Date().toISOString() } = {}) {
  const dir = directory.directoryOf(db);
  const { studies, studyImports } = studiesOf(db);
  db.funderDirectory = { ...(db.funderDirectory && typeof db.funderDirectory === 'object' ? db.funderDirectory : {}), records: dir.records, imports: dir.imports, studies, studyImports };
  const counts = { added: 0, updated: 0, unchanged: 0, older: 0, skipped: 0 };
  for (const item of plan.items) {
    if (item.action === 'skipped') { counts.skipped++; continue; }
    if (item.action === 'unchanged') { counts.unchanged++; continue; }
    if (item.action === 'older') { counts.older++; continue; }
    const previous = studies[item.key];
    studies[item.key] = {
      key: item.key, donorId: item.donorId, no: item.study.no, name: item.study.name, matchBy: item.matchBy,
      study: item.study, hash: item.hash, label: STUDY_LABEL, importedAt: now, fileName: text(item.file, 160),
      history: previous ? [{ at: previous.importedAt, checkedAt: previous.study.checkedAt, hash: previous.hash }, ...(previous.history || [])].slice(0, HISTORY_LIMIT) : [],
    };
    counts[item.action === 'new' ? 'added' : 'updated']++;
  }
  const changed = counts.added + counts.updated > 0;
  if (changed) db.funderDirectory.studyImports = [{ at: now, files: fileNames.map(name => text(name, 160)).slice(0, 20), entries: plan.summary.entries, ...counts }, ...studyImports].slice(0, IMPORT_LOG_LIMIT);
  return { changed, counts };
}

/** The latest study among a funder's directory records (null when none). */
function studyForRecords(db, records = []) {
  const { studies } = studiesOf(db);
  return records.map(record => studies[record.key]).filter(Boolean).sort((a, b) => b.study.checkedAt.localeCompare(a.study.checkedAt))[0] || null;
}

/**
 * Whether the team has confirmed the study: a team verification («آخر تحقق») on or after the study date.
 * Until then every study fact is shown as "from the official site on <date>, needs team confirmation".
 */
function studyConfirmation(donor, entry) {
  if (!entry) return null;
  const verified = clean(donor?.['آخر تحقق']).slice(0, 10), by = clean(donor?.['آخر تحقق بواسطة الجمعية']);
  const confirmed = Boolean(by && /^\d{4}-\d{2}-\d{2}$/.test(verified) && verified >= entry.study.checkedAt);
  return confirmed
    ? { confirmed: true, text: `من الموقع الرسمي في ${entry.study.checkedAt} — أكّده الفريق في ${verified} (${by})` }
    : { confirmed: false, text: `من الموقع الرسمي في ${entry.study.checkedAt}` };
}

/**
 * The page the monitor watches for a funder, and where it came from. A URL the team entered always wins; for a funder
 * created from the directory the study's monitor_url (a valid, non-social page) replaces the directory's home page;
 * a funder the team already had keeps its own page and only falls back to the study, then the directory site.
 */
function monitoringUrl({ donor = {}, records = [], entry = null, teamUpdate = {} }) {
  const team = clean(teamUpdate['رابط مصدر الرصد']) || clean(teamUpdate['رابط الموقع الرسمي']);
  const studyUrl = entry?.study?.monitorUrl || '';
  const directorySite = records.map(record => record.website).find(site => site?.crawl)?.url || '';
  if (team) return { url: team, from: 'team' };
  if (donor.directoryKey) {
    if (studyUrl) return { url: studyUrl, from: 'study' };
    const base = clean(donor['رابط مصدر الرصد']) || clean(donor['رابط الموقع الرسمي']);
    return base ? { url: base, from: 'directory' } : { url: '', from: '' };
  }
  const own = clean(donor['رابط مصدر الرصد']) || clean(donor['رابط الموقع الرسمي']);
  if (own) return { url: own, from: 'team' };
  if (studyUrl) return { url: studyUrl, from: 'study' };
  return directorySite ? { url: directorySite, from: 'directory' } : { url: '', from: '' };
}
/** Health-tier funders: «مجال صحي» in the directory, or the study found health or treatment support on the site. */
function isHealth(records, entry) { return Boolean(directory.tagsForRecords(records).health || entry?.study?.health === 'yes' || entry?.study?.treatment === 'yes'); }

module.exports = { monitoringUrl, isHealth, STUDY_LABEL, NOT_STATED, normalizeStudy, parseStudyFiles, planStudyImport, applyStudyImport, studiesOf, studyForRecords, studyConfirmation };
