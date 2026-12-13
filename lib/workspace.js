'use strict';
// Workspace schema: defaults, safe migration, activity log and integrity checks.
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
// Who is making the current request (name and radar role), set by the server around each API call.
const actorStore = new AsyncLocalStorage();
const actorName = () => actorStore.getStore()?.name || '';
const { normalizeName, canonicalUrl, riyadhDate, isIsoDay, daysUntil, isPastDeadline } = require('./core');

const SCHEMA_VERSION = 2;
const OBJECT_FIELDS = ['applications', 'opportunityApplications', 'donorUpdates', 'sourceReviews', 'pushEvents', 'organizationProfile', 'fitReviews'];
const ARRAY_FIELDS = ['manualOpportunities', 'customDonors', 'partners', 'tasks', 'needs', 'documents', 'pushSubscriptions', 'activity', 'submissions', 'gifts'];
const ACTIVITY_LIMIT = 1000;
const HISTORY_LIMIT = 50;

function emptyWorkspace() {
  const db = { version: 1, schemaVersion: SCHEMA_VERSION };
  for (const key of OBJECT_FIELDS) db[key] = {};
  for (const key of ARRAY_FIELDS) db[key] = [];
  return db;
}

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Fills missing collections so code can rely on them (no write, no data change). */
function withDefaults(value) {
  const db = { ...emptyWorkspace(), ...(isPlainObject(value) ? value : {}) };
  if (!isPlainObject(value) || !value.schemaVersion) db.schemaVersion = value?.schemaVersion || 1;
  return db;
}

/**
 * Upgrades a workspace object to SCHEMA_VERSION. Never deletes user data:
 * values of an unexpected type are moved to `_invalid` for manual review.
 * Returns { db, changed, notes }.
 */
function migrateWorkspace(input) {
  if (!isPlainObject(input)) throw Object.assign(new Error('بنية ملف مساحة العمل غير صالحة.'), { status: 400 });
  const db = JSON.parse(JSON.stringify(input));
  const notes = [];
  const from = Number(db.schemaVersion) || 1;
  if (!db.version) db.version = 1;
  for (const key of [...OBJECT_FIELDS, ...ARRAY_FIELDS]) {
    const wantArray = ARRAY_FIELDS.includes(key);
    if (db[key] === undefined || db[key] === null) { db[key] = wantArray ? [] : {}; continue; }
    if (wantArray ? !Array.isArray(db[key]) : !isPlainObject(db[key])) {
      db._invalid = db._invalid || {};
      db._invalid[key] = db[key];
      db[key] = wantArray ? [] : {};
      notes.push(`نُقلت قيمة غير صالحة للحقل ${key} إلى _invalid للمراجعة.`);
    }
  }
  for (const key of ['manualOpportunities', 'partners', 'tasks', 'needs', 'documents']) {
    db[key] = db[key].filter(item => {
      if (isPlainObject(item)) return true;
      db._invalid = db._invalid || {};
      (db._invalid[`${key}Items`] = db._invalid[`${key}Items`] || []).push(item);
      notes.push(`نُقل عنصر غير صالح من ${key} إلى _invalid.`);
      return false;
    });
    for (const item of db[key]) {
      if (!item.id) { item.id = crypto.randomUUID(); notes.push(`أُضيف معرّف لعنصر في ${key}.`); }
      if (!item.createdAt) item.createdAt = item.updatedAt || new Date(0).toISOString();
    }
  }
  for (const task of db.tasks) {
    if (task.relatedId !== undefined && task.relatedId !== null && typeof task.relatedId !== 'string') task.relatedId = String(task.relatedId);
    if (task.status === 'مكتملة' && !task.completedAt) task.completedAt = task.updatedAt || '';
  }
  const endpoints = new Set();
  const subs = db.pushSubscriptions.filter(item => isPlainObject(item) && item.endpoint && !endpoints.has(item.endpoint) && endpoints.add(item.endpoint));
  if (subs.length !== db.pushSubscriptions.length) { notes.push('أزيلت اشتراكات تنبيه مكررة.'); db.pushSubscriptions = subs; }
  if (from < SCHEMA_VERSION) notes.push(`ترقية بنية مساحة العمل من ${from} إلى ${SCHEMA_VERSION}.`);
  db.schemaVersion = Math.max(from, SCHEMA_VERSION);
  const changed = JSON.stringify(db) !== JSON.stringify(input);
  return { db, changed, notes };
}

/** Appends a short audit entry (no personal or sensitive content). */
function addActivity(db, entry) {
  db.activity = Array.isArray(db.activity) ? db.activity : [];
  const by = actorName();
  const event = { at: new Date().toISOString(), ...(by ? { by } : {}), ...entry };
  db.activity.unshift(event);
  if (db.activity.length > ACTIVITY_LIMIT) db.activity.length = ACTIVITY_LIMIT;
  // Review item 35: also queued for the append-only log, written once the workspace itself is saved. Not
  // enumerable, so it never lands in the saved document, and a retried write starts from a fresh read.
  if (!Object.hasOwn(db, PENDING)) Object.defineProperty(db, PENDING, { value: [], enumerable: false, writable: true });
  db[PENDING].push(event);
}
const PENDING = Symbol('pendingEvents');
/** The entries added since this document was read, taken once. */
function takePendingEvents(db) {
  const events = db?.[PENDING] || [];
  if (db?.[PENDING]) db[PENDING] = [];
  return events;
}

/** Appends a change entry to a record's own history when tracked fields change. */
function trackHistory(previous, next, fields) {
  const changes = {};
  for (const key of fields) if ((previous?.[key] ?? '') !== (next[key] ?? '')) changes[key] = { from: previous?.[key] ?? '', to: next[key] ?? '' };
  const history = Array.isArray(previous?.history) ? [...previous.history] : [];
  const by = actorName();
  if (Object.keys(changes).length) history.unshift({ at: next.updatedAt || new Date().toISOString(), ...(by ? { by } : {}), changes });
  return history.slice(0, HISTORY_LIMIT);
}

function groupDuplicates(items, keyFns) {
  const groups = new Map();
  for (const item of items) for (const fn of keyFns) {
    const key = fn(item);
    if (!key) continue;
    const list = groups.get(key) || [];
    if (!list.includes(item)) list.push(item);
    groups.set(key, list);
  }
  const seen = new Set(), out = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const signature = list.map(item => item.id).sort().join('|');
    if (seen.has(signature)) continue;
    seen.add(signature);
    out.push({ key, ids: list.map(item => item.id), labels: list.map(item => item.label) });
  }
  return out;
}

function donorKeys(donor) {
  const name = normalizeName(donor['الجهة']), site = canonicalUrl(donor['رابط الموقع الرسمي']);
  return [name && `name:${name}`, site && `site:${site}`];
}

/** Finds an existing donor that the candidate would duplicate (same normalised name or official site). */
function findDuplicateDonor(donors, candidate, ignoreId = null) {
  const [nameKey, siteKey] = donorKeys(candidate);
  return donors.find(donor => donor.id !== ignoreId && donorKeys(donor).some(key => key && (key === nameKey || key === siteKey))) || null;
}

const TERMINAL_TASK = 'مكتملة';

/**
 * Builds a read-only report of duplicates, broken links between records,
 * contradictory fields and untracked work. Nothing is modified.
 */
function integrityReport({ db, donors = [], monitored = [], sourceIds = [], now = new Date() }) {
  const today = riyadhDate(now);
  const needIds = new Set(db.needs.map(item => String(item.id)));
  const donorIds = new Set(donors.map(item => String(item.id)));
  const manualIds = new Set(db.manualOpportunities.map(item => String(item.id).toLowerCase()));
  const monitoredIds = new Set(monitored.map(item => String(item.id).toLowerCase()));
  const sources = new Set(sourceIds.map(String));
  const monitoredByUrl = new Map(monitored.filter(item => canonicalUrl(item.opportunityUrl)).map(item => [canonicalUrl(item.opportunityUrl), item]));

  const idCounts = new Map();
  for (const donor of donors) idCounts.set(String(donor.id), (idCounts.get(String(donor.id)) || 0) + 1);

  const report = {
    generatedAt: now.toISOString(),
    duplicates: {
      donors: groupDuplicates(donors.map(d => ({ id: d.id, label: d['الجهة'], d })), [x => normalizeName(x.d['الجهة']) && `name:${normalizeName(x.d['الجهة'])}`, x => canonicalUrl(x.d['رابط الموقع الرسمي']) && `site:${canonicalUrl(x.d['رابط الموقع الرسمي'])}`]),
      donorIdCollisions: [...idCounts].filter(([, count]) => count > 1).map(([id]) => id),
      manualOpportunities: groupDuplicates(db.manualOpportunities.map(o => ({ id: o.id, label: o.title, o })), [x => canonicalUrl(x.o.opportunityUrl) && `url:${canonicalUrl(x.o.opportunityUrl)}`, x => normalizeName(x.o.title) && `title:${normalizeName(x.o.title)}|${normalizeName(x.o.sourceName)}`]),
      manualAlsoMonitored: db.manualOpportunities.filter(o => monitoredByUrl.has(canonicalUrl(o.opportunityUrl))).map(o => ({ manualId: o.id, monitoredId: monitoredByUrl.get(canonicalUrl(o.opportunityUrl)).id, title: o.title })),
      needs: groupDuplicates(db.needs.map(n => ({ id: n.id, label: n.name, n })), [x => normalizeName(x.n.name) && `name:${normalizeName(x.n.name)}`]),
      partners: groupDuplicates(db.partners.map(p => ({ id: p.id, label: p.name, p })), [x => normalizeName(x.p.name) && `name:${normalizeName(x.p.name)}`]),
      documents: groupDuplicates(db.documents.map(d => ({ id: d.id, label: d.displayName, d })), [x => normalizeName(x.d.displayName) && `doc:${normalizeName(x.d.category)}|${normalizeName(x.d.displayName)}|${normalizeName(x.d.periodLabel)}`]),
      openTasks: groupDuplicates(db.tasks.filter(t => t.status !== TERMINAL_TASK).map(t => ({ id: t.id, label: t.title, t })), [x => normalizeName(x.t.title) && `task:${normalizeName(x.t.title)}|${x.t.relatedType || ''}|${x.t.relatedId || ''}`]),
    },
    brokenLinks: {
      tasks: db.tasks.filter(t => t.status !== TERMINAL_TASK).filter(t => {
        const id = String(t.relatedId || '');
        if (!id) return false;
        if (t.relatedType === 'احتياج') return !needIds.has(id);
        if (t.relatedType === 'جهة دعم') return /^\d+$/.test(id) && !donorIds.has(id);
        if (t.relatedType === 'فرصة') return /^[\da-f-]{36}$/i.test(id) && !manualIds.has(id.toLowerCase());
        if (t.relatedType === 'فرصة مرصودة') return /^[\da-f]{20}$/i.test(id) && monitored.length > 0 && !monitoredIds.has(id.toLowerCase());
        if (t.relatedType === 'مصدر رصد') return sources.size > 0 && !sources.has(id);
        return false;
      }).map(t => ({ id: t.id, title: t.title, relatedType: t.relatedType, relatedId: t.relatedId })),
      opportunityNeedLinks: [
        ...Object.entries(db.opportunityApplications).filter(([, r]) => r?.needId && !needIds.has(String(r.needId))).map(([id, r]) => ({ kind: 'auto', id, needId: r.needId })),
        ...db.manualOpportunities.filter(o => o.needId && !needIds.has(String(o.needId))).map(o => ({ kind: 'manual', id: o.id, needId: o.needId })),
      ],
      applicationsForUnknownDonors: donors.length ? Object.keys(db.applications).filter(id => !donorIds.has(id)) : [],
    },
    conflicts: [],
    untracked: [],
    documents: { expired: [], expiringWithin60Days: [], readyWithoutLink: [] },
  };

  const conflict = (kind, id, title, issue) => report.conflicts.push({ kind, id, title, issue });
  for (const o of db.manualOpportunities) {
    if (o.status === 'تم التحقق' && (o.windowStatus || 'يحتاج تحقق') === 'يحتاج تحقق') conflict('manual', o.id, o.title, 'مرحلة «تم التحقق» بينما نافذة التقديم غير متحقق منها.');
    if (o.windowStatus === 'مفتوح' && isPastDeadline(o.deadline, now)) conflict('manual', o.id, o.title, 'النافذة مسجلة مفتوحة رغم انقضاء الموعد النهائي.');
    if (o.status === 'مغلقة' && o.windowStatus === 'مفتوح') conflict('manual', o.id, o.title, 'الفرصة مسجلة «مغلقة» بينما النافذة «مفتوح».');
    if (['قيد التجهيز', 'تم التحقق'].includes(o.status) && !String(o.owner || '').trim()) report.untracked.push({ kind: 'manual', id: o.id, title: o.title, missing: 'المسؤول' });
    if (['قيد التجهيز', 'تم التحقق', 'مرصودة', 'يحتاج تحقق'].includes(o.status) && !String(o.nextAction || '').trim() && !isIsoDay(o.nextFollowup)) report.untracked.push({ kind: 'manual', id: o.id, title: o.title, missing: 'الخطوة التالية أو موعد المتابعة' });
  }
  for (const [id, r] of Object.entries(db.opportunityApplications)) {
    if (!r) continue;
    if (r.status === 'تم التقديم' && !r.date) conflict('auto', id, '', 'مرحلة «تم التقديم» دون تاريخ تقديم.');
    if (r.status === 'قيد التجهيز' && !String(r.owner || '').trim()) report.untracked.push({ kind: 'auto', id, title: '', missing: 'المسؤول' });
  }
  for (const [id, r] of Object.entries(db.applications)) {
    if (r?.status === 'تم التقديم' && !r.date) conflict('donor-application', id, '', 'مرحلة «تم التقديم» دون تاريخ تقديم.');
    if (r?.status === 'قيد التجهيز' && !String(r.owner || '').trim()) report.untracked.push({ kind: 'donor-application', id, title: '', missing: 'المسؤول' });
  }
  for (const t of db.tasks) {
    if (t.status === TERMINAL_TASK) continue;
    const missing = [!String(t.owner || '').trim() && 'المسؤول', !isIsoDay(t.dueDate) && 'موعد الاستحقاق'].filter(Boolean);
    if (missing.length) report.untracked.push({ kind: 'task', id: t.id, title: t.title, missing: missing.join(' و') });
    else if (t.dueDate < today) report.untracked.push({ kind: 'task', id: t.id, title: t.title, missing: 'المهمة متأخرة عن موعدها' });
  }
  for (const d of db.documents) {
    const days = daysUntil(d.expiresAt, now);
    if (days !== null && days < 0) report.documents.expired.push({ id: d.id, displayName: d.displayName, expiresAt: d.expiresAt });
    else if (days !== null && days <= 60) report.documents.expiringWithin60Days.push({ id: d.id, displayName: d.displayName, expiresAt: d.expiresAt, daysLeft: days });
    if (d.status === 'جاهز' && !d.url) report.documents.readyWithoutLink.push({ id: d.id, displayName: d.displayName });
  }
  const count = value => Array.isArray(value) ? value.length : Object.values(value).reduce((sum, item) => sum + count(item), 0);
  report.summary = {
    duplicates: count(report.duplicates), brokenLinks: count(report.brokenLinks), conflicts: report.conflicts.length,
    untracked: report.untracked.length, expiredDocuments: report.documents.expired.length, expiringDocuments: report.documents.expiringWithin60Days.length,
  };
  return report;
}

module.exports = { actorStore, SCHEMA_VERSION, OBJECT_FIELDS, ARRAY_FIELDS, emptyWorkspace, withDefaults, migrateWorkspace, addActivity, takePendingEvents, trackHistory, findDuplicateDonor, integrityReport, isPlainObject };
