'use strict';
// The radar side of the Qalbi ⇄ Radar link (docs: the shared contract, "Qalbi ⇄ Radar link").
//
// On only when QALBI_RADAR_SECRET and QALBI_URL are both set; otherwise nothing here runs and the radar stays open.
//   1. Cases → needs: Qalbi's published cases become needs linked by case code. Qalbi owns the title, goal, raised,
//      remaining, stage, deadline and category of such a need; everything the team writes on it stays the team's.
//   2. Grants: received money the team allocates to a case need is sent to Qalbi as a pending grant (PUT), withdrawn
//      while still pending (DELETE), and its admin decision read back (GET). Every change goes through an outbox kept
//      in the workspace (db.qalbiGrants), retried with backoff, so nothing is lost when Qalbi is unreachable.
//      An admin decision (409) is shown and never retried blindly.
//   3. SSO: a short-lived HMAC token from the Qalbi admin panel opens a radar session.
//
// Server-to-server only: the secret never leaves this process and is never logged.

const crypto = require('node:crypto');
const log = require('./log');
const { text, riyadhDate, isIsoDay, normalizeName } = require('./core');
const ws = require('./workspace');
const caseFunding = require('./case-funding');

const TIMEOUT_MS = 10_000;
const PULL_INTERVAL_MS = 15 * 60 * 1000;
const FLUSH_INTERVAL_MS = 30 * 1000;
const RADAR_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SSO_SKEW_S = 30;
const SSO_MAX_LIFETIME_S = 10 * 60;
const BACKOFF_BASE_MS = 30 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;
const FLUSH_BATCH = 50;

// Fields of a case need that come from Qalbi and are never edited in the radar.
const LOCKED_FIELDS = ['name', 'category', 'unit', 'requiredAmount', 'availableAmount', 'costSource', 'costSourceCheckedAt', 'availableAmountSource', 'availableAmountCheckedAt', 'sourceUrl', 'sourceStatus', 'sourceCheckedAt', 'qalbi'];
const FUNDED_STAGES = new Set(['funded', 'fully_funded']);
const CLOSED_STAGES = new Set(['completed', 'closed', 'archived', 'cancelled', 'canceled', 'done']);

/** Link settings, read from the environment on every call (so turning it on or off needs no code path). */
function config(env = process.env) {
  const secret = String(env.QALBI_RADAR_SECRET || '');
  let url = '';
  try {
    const parsed = new URL(String(env.QALBI_URL || '').trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    // https only; plain http is accepted for a local test server.
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local)) url = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {}
  // Same rule as the Qalbi side: a secret shorter than 32 characters means the link is off.
  return { on: Boolean(secret.length >= 32 && url), url, secret };
}

/** Where an unauthenticated visitor is sent to sign in through the Qalbi admin panel. */
function loginUrl(cfg, next = '/') {
  const safe = safeNext(next);
  return `${cfg.url}/admin/radar${safe && safe !== '/' ? `?next=${encodeURIComponent(safe)}` : ''}`;
}

/** A same-origin path to return to after sign-in, or '/' when the value is missing or points elsewhere. */
function safeNext(value) {
  const raw = String(value || '');
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || /[\u0000-\u001f]/.test(raw) || raw.length > 500) return '/';
  try {
    const parsed = new URL(raw, 'http://radar.invalid');
    if (parsed.origin !== 'http://radar.invalid' || parsed.pathname.startsWith('/sso')) return '/';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch { return '/'; }
}

async function remote(cfg, method, path, body) {
  let response;
  try {
    response = await fetch(cfg.url + path, {
      method,
      headers: { Authorization: `Bearer ${cfg.secret}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
  } catch (error) {
    return { status: 0, data: null, network: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  const raw = await response.text().catch(() => '');
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch {}
  return { status: response.status, data };
}

/** The month's totals from Qalbi for the board report: { ok, data } or { ok:false, reason }. Totals only, no names. */
async function fetchMonthSummary(cfg, month) {
  if (!cfg.on) return { ok: false, reason: 'off' };
  const r = await remote(cfg, 'GET', `/api/radar/summary?month=${encodeURIComponent(month)}`);
  if (r.status !== 200 || !r.data || typeof r.data !== 'object') return { ok: false, reason: r.network || `status ${r.status}` };
  const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0), d = r.data;
  return { ok: true, data: {
    donations: { count: n(d.donations?.count), total: n(d.donations?.total_halalas) / 100, gifts: n(d.donations?.gifts) },
    cases: { added: n(d.cases?.added), funded: n(d.cases?.funded), treatmentStarted: n(d.cases?.treatment_started), completed: n(d.cases?.completed) },
    grants: { approved: n(d.grants?.approved), approvedAmount: n(d.grants?.approved_halalas) / 100 },
    now: { raising: n(d.now?.raising), urgent: n(d.now?.urgent), remaining: n(d.now?.remaining_halalas) / 100, raisedAll: n(d.now?.raised_all_halalas) / 100 },
  } };
}

// ---------- 1. Cases → needs ----------

const halalas = value => Number.isInteger(value) && value >= 0 && value <= 1e14 ? value : null;
const riyals = value => value === null ? null : Math.round(value) / 100;

function caseState(item) {
  const stage = String(item.stage || '').toLowerCase();
  if (CLOSED_STAGES.has(stage)) return 'closed';
  if (FUNDED_STAGES.has(stage)) return 'funded';
  if (item.goal_halalas > 0 && item.remaining_halalas === 0) return 'funded';
  return 'active';
}

/** One case from Qalbi's feed, checked and reduced to what the radar keeps. Returns null when unusable. */
function normalizeCase(item) {
  if (!item || typeof item !== 'object') return null;
  const code = text(item.code, 60);
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(code)) return null;
  const title = text(item.title, 180);
  if (!title) return null;
  const goal = halalas(item.goal_halalas), raised = halalas(item.raised_halalas);
  let remaining = halalas(item.remaining_halalas);
  if (remaining === null && goal !== null && raised !== null) remaining = Math.max(0, goal - raised);
  let url = '';
  try { const parsed = new URL(String(item.url || '')); if (['https:', 'http:'].includes(parsed.protocol)) url = parsed.href; } catch {}
  const deadline = isIsoDay(item.deadline) ? String(item.deadline) : '';
  const out = {
    code, title,
    category: text(item.category, 60), categoryLabel: text(item.category_label, 100),
    group: text(item.group, 60), groupLabel: text(item.group_label, 100),
    goal: riyals(goal), raised: riyals(raised), remaining: riyals(remaining),
    approvedGrants: riyals(halalas(item.approved_grants_halalas)), pendingGrants: riyals(halalas(item.pending_grants_halalas)),
    stage: text(item.stage, 40), stageLabel: text(item.stage_label, 80) || text(item.stage, 40),
    urgent: item.urgent === true, deadline, url,
  };
  out.state = caseState({ stage: out.stage, goal_halalas: goal, remaining_halalas: remaining });
  return out;
}

const STATE_LABEL = { active: 'قيد الجمع', funded: 'اكتمل تمويلها', closed: 'مغلقة' };

/**
 * Applies Qalbi's case list to the workspace: creates a need for a new case, refreshes the Qalbi-owned fields of a
 * known one, never touches the team's fields, and never deletes (a case missing from the feed is only marked).
 */
function applyCases(db, payload, now = new Date()) {
  const list = Array.isArray(payload?.cases) ? payload.cases : null;
  if (!list) throw Object.assign(new Error('رد قلبي لا يحوي قائمة الحالات.'), { code: 'bad_payload' });
  db.needs = Array.isArray(db.needs) ? db.needs : [];
  const stamp = now.toISOString(), day = riyadhDate(now);
  const generatedAt = text(payload.generated_at, 40);
  const seen = new Set(), counts = { created: 0, updated: 0, unchanged: 0, missing: 0, skipped: 0 };
  for (const raw of list) {
    const item = normalizeCase(raw);
    if (!item || seen.has(item.code)) { counts.skipped++; continue; }
    seen.add(item.code);
    let need = db.needs.find(n => n?.qalbi?.code === item.code);
    const isNew = !need;
    if (isNew) need = { id: crypto.randomUUID(), createdAt: stamp, updatedAt: stamp, source: 'qalbi' };
    // A team need may already carry this title; the case keeps its code beside the title so both stay findable.
    const clash = db.needs.some(n => n !== need && normalizeName(n.name) === normalizeName(item.title));
    const name = clash ? `${item.title} (${item.code})`.slice(0, 180) : item.title;
    const previous = need.qalbi || null;
    const locked = {
      name,
      category: item.categoryLabel || item.groupLabel || 'حالة علاجية',
      unit: 'ريال',
      requiredAmount: item.goal,
      availableAmount: item.raised,
      costSource: item.goal === null ? '' : 'هدف الحالة المعلن في منصة قلبي',
      costSourceCheckedAt: item.goal === null ? '' : day,
      availableAmountSource: item.raised === null ? '' : 'المجموع المعلن للحالة في منصة قلبي',
      availableAmountCheckedAt: item.raised === null ? '' : day,
      sourceUrl: item.url,
      sourceStatus: '',
      sourceCheckedAt: day,
    };
    const qalbi = { ...item, syncedAt: stamp, generatedAt, missing: false };
    // Which of Qalbi's own fields moved. Compared key by key and value by value, never as one JSON string:
    // Postgres JSONB stores keys in its own order, so a whole-object string differs on every pull even when
    // nothing changed (the «updated 6, unchanged 0» of 13 Dec 2026).
    const qalbiKeys = previous ? [...new Set([...Object.keys(previous), ...Object.keys(qalbi)])].filter(k => !['syncedAt', 'generatedAt'].includes(k) && !sameValue(previous[k], qalbi[k])) : ['(first sync)'];
    const lockedChanged = isNew ? [] : LOCKED_FIELDS.filter(k => k !== 'qalbi' && k !== 'costSourceCheckedAt' && k !== 'availableAmountCheckedAt' && k !== 'sourceCheckedAt' && (need[k] ?? '') !== (locked[k] ?? ''));
    const changed = isNew || qalbiKeys.length > 0 || lockedChanged.length > 0;
    // Review item 38: say which fields the pull changed, so a figure that moved is traceable (amounts and labels only).
    const fieldChanges = isNew ? [] : [
      ['name', 'الاسم'], ['requiredAmount', 'الهدف'], ['availableAmount', 'المجموع'], ['category', 'التصنيف'], ['sourceUrl', 'الرابط'],
    ].filter(([k]) => (need[k] ?? '') !== (locked[k] ?? '')).map(([k, label]) => ({ field: k, label, from: need[k] ?? null, to: locked[k] ?? null }));
    Object.assign(need, locked, { qalbi, source: 'qalbi' });
    if (isNew) {
      db.needs.unshift(need);
      counts.created++;
      ws.addActivity(db, { type: 'need', id: need.id, action: 'qalbi-case', summary: `حالة من قلبي: ${item.title}` });
    } else if (changed) {
      need.updatedAt = stamp;
      counts.updated++;
      if (fieldChanges.length) {
        const shown = c => c.field.endsWith('Amount') ? (c.from === null ? 'غير معلن' : Number(c.from).toLocaleString('en-US')) + ' ← ' + (c.to === null ? 'غير معلن' : Number(c.to).toLocaleString('en-US')) : '';
        ws.addActivity(db, { type: 'need', id: need.id, action: 'qalbi-update', summary: `${item.title}: تغيّر من قلبي ${fieldChanges.map(c => shown(c) ? `${c.label} (${shown(c)})` : c.label).join('، ')}`.slice(0, 300) });
      }
      // Which fields moved, including Qalbi's own (names only): this is how a field that changes on every pull is found.
      log.info('qalbi_case_changed', { code: item.code, fields: [...new Set([...fieldChanges.map(c => c.field), ...lockedChanged])].concat(qalbiKeys.map(k => `qalbi.${k}`)) });
      if (previous && previous.stage !== item.stage) ws.addActivity(db, { type: 'need', id: need.id, action: 'qalbi-stage', summary: `${item.title}: ${item.stageLabel || item.stage}` });
    } else counts.unchanged++;
  }
  for (const need of db.needs) {
    if (!need?.qalbi?.code || seen.has(need.qalbi.code) || need.qalbi.missing) continue;
    need.qalbi = { ...need.qalbi, missing: true, syncedAt: stamp };
    counts.missing++;
  }
  return counts;
}

/** Deep equality that ignores object key order (JSONB reorders keys); arrays keep their order. */
function sameValue(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!sameValue(a[k], b[k])) return false;
  return true;
}

/** Restores the Qalbi-owned fields of a case need after a team edit, so only team fields change. */
function keepLockedFields(next, current) {
  if (!current?.qalbi) return next;
  for (const key of LOCKED_FIELDS) {
    if (current[key] === undefined) delete next[key];
    else next[key] = current[key];
  }
  next.source = 'qalbi';
  return next;
}

// ---------- 2. Grants ----------

/** The grants Qalbi should hold now: received money allocated to case needs. Pledges are never sent. */
function desiredGrants(db) {
  const needs = new Map((db.needs || []).filter(n => n?.qalbi?.code).map(n => [String(n.id), n]));
  const partners = new Map((db.partners || []).map(p => [String(p.id), p]));
  const out = new Map();
  const add = (radarId, gift, needId, amount, allocationId) => {
    const need = needs.get(String(needId));
    if (!need || !RADAR_ID_RE.test(radarId) || !(amount > 0)) return;
    const funder = text(partners.get(String(gift.partnerId || ''))?.name || gift.donorName || 'متبرع مسجل في المرصد', 160);
    const note = text(`تخصيص من تبرع مسجل في مرصد قلبي${gift.reference ? ` · مرجع ${gift.reference}` : ''}`, 500);
    out.set(radarId, {
      radar_id: radarId, giftId: gift.id, allocationId: allocationId || '', needId: String(need.id),
      body: { case_code: need.qalbi.code, amount_halalas: Math.round(amount * 100), funder_name: funder, received_on: gift.receivedAt, note },
    });
  };
  for (const gift of db.gifts || []) {
    if (gift?.status !== 'مستلم' || !isIsoDay(gift.receivedAt)) continue;
    if (gift.restriction === 'احتياج') add(`g-${gift.id}`, gift, gift.needId, gift.amount, '');
    else for (const a of gift.allocations || []) add(`a-${a.id}`, gift, a.needId, a.amount, a.id);
  }
  // Money a funder paid on an application linked to a case, with its proof (lib/case-funding.js).
  for (const g of caseFunding.receiptGrants(db)) {
    if (!RADAR_ID_RE.test(g.radarId)) continue;
    const note = text(`منحة مستلمة من جهة مانحة، مسجلة في مرصد قلبي${g.reference ? ` · مرجع ${g.reference}` : ''}`, 500);
    out.set(g.radarId, {
      radar_id: g.radarId, giftId: '', allocationId: '', applicationKey: g.key, needId: g.needId,
      body: { case_code: g.caseCode, amount_halalas: Math.round(g.amount * 100), funder_name: text(g.funder, 160), received_on: g.receivedOn, note },
    });
  }
  return out;
}

const keyOf = body => JSON.stringify(body);

/**
 * Brings the outbox in line with the workspace: a new or changed grant is queued for PUT, a removed one for DELETE
 * (only while it may still be pending in Qalbi). Runs inside the same write as the change that caused it.
 */
function reconcile(db, now = new Date()) {
  const grants = db.qalbiGrants = ws.isPlainObject(db.qalbiGrants) ? db.qalbiGrants : {};
  const desired = desiredGrants(db), stamp = now.toISOString();
  for (const [id, d] of desired) {
    const e = grants[id] ||= { radar_id: id, remoteStatus: '', sentKey: '', attempts: 0, sync: 'queued', want: null, createdAt: stamp };
    const key = keyOf(d.body);
    Object.assign(e, { giftId: d.giftId, allocationId: d.allocationId, applicationKey: d.applicationKey || '', needId: d.needId, caseCode: d.body.case_code, amount: d.body.amount_halalas / 100, funderName: d.body.funder_name, receivedOn: d.body.received_on, body: d.body, orphan: false });
    if (key === e.sentKey) { if (e.want || ['conflict', 'blocked'].includes(e.sync)) Object.assign(e, { want: null, sync: 'sent', error: '', stuckKey: '', pendingKey: '' }); continue; }
    if (e.stuckKey === key && ['conflict', 'blocked'].includes(e.sync)) continue; // the same body was refused: wait for a change or a manual retry
    if (e.want !== 'put' || e.pendingKey !== key) Object.assign(e, { want: 'put', pendingKey: key, sync: 'queued', attempts: 0, nextAttemptAt: stamp, error: '', stuckKey: '', updatedAt: stamp });
  }
  for (const [id, e] of Object.entries(grants)) {
    if (desired.has(id) || e.want === 'delete' || e.orphan) continue;
    const reachedQalbi = Boolean(e.sentKey || e.remoteStatus || e.attempts > 0 || e.sync === 'failed');
    if (e.remoteStatus === 'approved') { Object.assign(e, { orphan: true, want: null, sync: 'conflict', error: 'اعتُمدت في قلبي، وأُلغي تخصيصها في المرصد؛ راجع إدارة قلبي.', updatedAt: stamp }); continue; }
    if (!reachedQalbi || ['rejected', 'withdrawn'].includes(e.remoteStatus)) { delete grants[id]; continue; }
    Object.assign(e, { want: 'delete', pendingKey: '', sync: 'queued', attempts: 0, nextAttemptAt: stamp, error: '', stuckKey: '', updatedAt: stamp });
  }
  return grants;
}

/**
 * Refuses a change that would alter or remove a grant Qalbi has already approved: an admin decision is never
 * changed from the radar. Call it inside the write, after the change; throwing leaves nothing saved.
 */
function assertDecidedUnchanged(db) {
  const grants = ws.isPlainObject(db.qalbiGrants) ? db.qalbiGrants : {};
  const approved = Object.values(grants).filter(e => e.remoteStatus === 'approved' && !e.orphan);
  if (!approved.length) return;
  const desired = desiredGrants(db);
  for (const e of approved) {
    const d = desired.get(e.radar_id);
    if (!d || keyOf(d.body) !== e.sentKey) {
      throw Object.assign(new Error(`اعتمدت قلبي منحة بمبلغ ${Number(e.amount || 0).toLocaleString('en-US')} ريال لهذه الحالة؛ لا يُعدَّل التخصيص أو يُلغى من المرصد. راجع إدارة قلبي.`), { status: 409, extra: { qalbiGrant: e.radar_id } });
    }
  }
}

function backoff(attempts) { return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1)); }

const REMOTE_STATUSES = new Set(['pending', 'approved', 'rejected', 'withdrawn']);

/** What the team sees for one grant: a short label and a tone. */
function grantView(e) {
  let label, tone;
  if (e.orphan) { label = 'معتمدة في قلبي'; tone = 'solid'; }
  else if (e.sync === 'conflict') { label = e.remoteStatus === 'rejected' ? 'مرفوضة' : e.remoteStatus === 'approved' ? 'معتمدة في قلبي' : 'قرار قلبي قائم'; tone = 'urgent'; }
  else if (e.sync === 'blocked') { label = 'لم تقبلها قلبي'; tone = 'urgent'; }
  else if (e.want === 'delete') { label = e.sync === 'failed' ? 'السحب لم يصل بعد' : 'جارٍ السحب'; tone = 'warn'; }
  else if (e.want === 'put' && e.sync === 'failed') { label = 'لم تُرسل بعد'; tone = 'warn'; }
  else if (e.want === 'put') { label = e.sentKey ? 'تعديل بانتظار الإرسال' : 'في قائمة الإرسال'; tone = 'warn'; }
  else if (e.remoteStatus === 'approved') { label = 'معتمدة في قلبي'; tone = 'solid'; }
  else if (e.remoteStatus === 'rejected') { label = 'مرفوضة'; tone = 'urgent'; }
  else if (e.remoteStatus === 'withdrawn') { label = 'مسحوبة'; tone = 'muted'; }
  else { label = 'بانتظار اعتماد قلبي'; tone = 'warn'; }
  return {
    radar_id: e.radar_id, giftId: e.giftId || '', allocationId: e.allocationId || '', applicationKey: e.applicationKey || '', needId: e.needId || '', caseCode: e.caseCode || '',
    amount: e.amount ?? null, funderName: e.funderName || '', receivedOn: e.receivedOn || '',
    remoteStatus: e.remoteStatus || '', sync: e.sync || '', want: e.want || null, label, tone,
    error: e.error || '', nextAttemptAt: e.want && e.sync === 'failed' ? e.nextAttemptAt || '' : '',
    decidedAt: e.decidedAt || '', decidedByName: e.decidedByName || '', orphan: Boolean(e.orphan),
    retryable: ['failed', 'blocked'].includes(e.sync),
  };
}

function statusView(db, cfg = config()) {
  if (!cfg.on) return { on: false };
  const grants = Object.values(ws.isPlainObject(db.qalbiGrants) ? db.qalbiGrants : {}).map(grantView);
  const link = ws.isPlainObject(db.qalbiLink) ? db.qalbiLink : {};
  return {
    on: true, url: cfg.url,
    lastPullAt: link.lastPullAt || '', lastPullOkAt: link.lastPullOkAt || '', lastError: link.lastError || '', caseCount: link.caseCount ?? null,
    grants,
    queue: { waiting: grants.filter(g => g.want).length, failed: grants.filter(g => g.sync === 'failed').length, attention: grants.filter(g => ['conflict', 'blocked'].includes(g.sync)).length },
  };
}

/**
 * The sync engine bound to the server's workspace access. deps: { readDb, mutateDb }.
 */
function createSync({ readDb, mutateDb }) {
  let flushing = null, again = false, pulling = null;

  async function pullCases({ now = () => new Date() } = {}) {
    const cfg = config();
    if (!cfg.on) return { on: false };
    if (pulling) return pulling;
    pulling = (async () => {
      const result = await remote(cfg, 'GET', '/api/radar/cases');
      const at = now();
      if (result.status !== 200) {
        const message = result.status === 401 ? 'رفضت قلبي مفتاح الربط؛ راجع إعداد الربط.' : 'تعذر جلب الحالات من قلبي الآن؛ تبقى آخر بيانات محفوظة.';
        log.warn('qalbi_cases_pull_failed', { status: result.status || result.network });
        await mutateDb(db => { db.qalbiLink = { ...(db.qalbiLink || {}), lastPullAt: at.toISOString(), lastError: message }; });
        return { ok: false, error: message };
      }
      try {
        const counts = await mutateDb(db => {
          const c = applyCases(db, result.data, at);
          db.qalbiLink = { ...(db.qalbiLink || {}), lastPullAt: at.toISOString(), lastPullOkAt: at.toISOString(), lastError: '', caseCount: Array.isArray(result.data?.cases) ? result.data.cases.length : 0 };
          reconcile(db, at);
          return c;
        });
        log.info('qalbi_cases_pulled', counts);
        return { ok: true, counts };
      } catch (error) {
        if (error.status) throw error;
        log.warn('qalbi_cases_pull_failed', { status: 'bad_payload' });
        await mutateDb(db => { db.qalbiLink = { ...(db.qalbiLink || {}), lastPullAt: at.toISOString(), lastError: 'رد قلبي بصيغة غير متوقعة؛ تبقى آخر بيانات محفوظة.' }; });
        return { ok: false, error: 'bad_payload' };
      }
    })().finally(() => { pulling = null; });
    return pulling;
  }

  async function flushOnce({ force = false, now = () => new Date() } = {}) {
    const cfg = config();
    if (!cfg.on) return { sent: 0 };
    const db = await readDb();
    const at = now();
    const due = Object.values(ws.isPlainObject(db.qalbiGrants) ? db.qalbiGrants : {})
      .filter(e => e.want && (force || !e.nextAttemptAt || Date.parse(e.nextAttemptAt) <= at.getTime()))
      .slice(0, FLUSH_BATCH);
    if (!due.length) return { sent: 0 };
    const results = [];
    for (const e of due) {
      const path = `/api/radar/grants/${encodeURIComponent(e.radar_id)}`;
      if (e.want === 'put') results.push({ id: e.radar_id, op: 'put', key: keyOf(e.body), ...(await remote(cfg, 'PUT', path, e.body)) });
      else results.push({ id: e.radar_id, op: 'delete', ...(await remote(cfg, 'DELETE', path)) });
    }
    const counts = { sent: 0, failed: 0, conflicts: 0, refused: 0 };
    await mutateDb(current => {
      const grants = current.qalbiGrants ||= {};
      const stamp = now().toISOString();
      for (const r of results) {
        const e = grants[r.id];
        if (!e) continue;
        if (r.op === 'put' && (e.want !== 'put' || keyOf(e.body) !== r.key)) continue; // changed meanwhile: the newer body goes next time
        if (r.op === 'delete' && e.want !== 'delete') continue;
        const remoteStatus = REMOTE_STATUSES.has(r.data?.status) ? r.data.status : '';
        if (r.op === 'put' && (r.status === 200 || r.status === 201)) {
          Object.assign(e, { sentKey: r.key, pendingKey: '', want: null, sync: 'sent', remoteStatus: remoteStatus || (r.status === 201 ? 'pending' : e.remoteStatus || 'pending'), attempts: 0, error: '', stuckKey: '', sentAt: stamp, updatedAt: stamp });
          counts.sent++;
        } else if (r.op === 'delete' && (r.status === 200 || r.status === 404)) {
          delete grants[r.id];
          counts.sent++;
        } else if (r.status === 409 && !(r.op === 'delete' && remoteStatus === 'rejected')) {
          counts.conflicts++;
          if (r.op === 'put') Object.assign(e, { want: null, sync: 'conflict', stuckKey: r.key, remoteStatus: remoteStatus || e.remoteStatus, error: 'قرار قلبي قائم على هذه المنحة؛ لم يُرسل التعديل. راجع إدارة قلبي.', updatedAt: stamp });
          else Object.assign(e, { want: null, sync: 'conflict', orphan: true, remoteStatus: remoteStatus || 'approved', error: 'اعتُمدت في قلبي قبل السحب؛ لم تُسحب. راجع إدارة قلبي.', updatedAt: stamp });
        } else if (r.op === 'delete' && r.status === 409 && remoteStatus === 'rejected') {
          delete grants[r.id]; // rejected in Qalbi before the withdrawal: nothing left to withdraw
          counts.sent++;
        } else if ([400, 413, 422].includes(r.status)) {
          // Permanent for this body: shown, not retried until the data changes or the team retries deliberately.
          counts.refused++;
          const message = r.data?.error === 'case_not_found' ? 'الحالة غير منشورة في قلبي الآن.'
            : r.status === 413 ? 'رفضت قلبي الطلب لأنه أكبر من المسموح.'
            : `رفضت قلبي البيانات${r.data?.field ? ` (${text(r.data.field, 40)})` : ''}.`;
          Object.assign(e, { want: null, blockedOp: r.op, sync: 'blocked', stuckKey: r.key || '', error: message, updatedAt: stamp });
        } else {
          counts.failed++;
          e.attempts = (e.attempts || 0) + 1;
          const message = r.status === 401 ? 'رفضت قلبي مفتاح الربط؛ راجع إعداد الربط. ستُعاد المحاولة تلقائيًا.' : 'تعذر الوصول إلى قلبي؛ ستُعاد المحاولة تلقائيًا.';
          Object.assign(e, { sync: 'failed', error: message, nextAttemptAt: new Date(at.getTime() + backoff(e.attempts)).toISOString(), updatedAt: stamp });
        }
      }
    });
    log.info('qalbi_grants_flushed', counts);
    return counts;
  }

  /** Sends what is due in the outbox. One run at a time; a call during a run schedules one more run. */
  function flush(options = {}) {
    if (flushing) { again = true; return flushing; }
    flushing = (async () => {
      let total = { sent: 0, failed: 0, conflicts: 0, refused: 0 };
      try {
        do {
          again = false;
          const c = await flushOnce(options);
          for (const k of Object.keys(total)) total[k] += c[k] || 0;
        } while (again);
      } finally { flushing = null; }
      return total;
    })();
    return flushing;
  }

  async function refreshStatuses() {
    const cfg = config();
    if (!cfg.on) return { on: false };
    const db = await readDb();
    const ids = Object.values(ws.isPlainObject(db.qalbiGrants) ? db.qalbiGrants : {}).filter(e => e.sentKey || e.remoteStatus).map(e => e.radar_id);
    let updated = 0, failed = false, requeued = 0;
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const r = await remote(cfg, 'GET', `/api/radar/grants?ids=${chunk.map(encodeURIComponent).join(',')}`);
      if (r.status !== 200 || !Array.isArray(r.data?.grants)) { failed = true; log.warn('qalbi_grant_status_failed', { status: r.status || r.network }); continue; }
      await mutateDb(current => {
        const grants = current.qalbiGrants ||= {};
        for (const g of r.data.grants) {
          const e = grants[g?.radar_id];
          if (!e || !REMOTE_STATUSES.has(g.status)) continue;
          const decidedAt = text(g.decided_at, 40), decidedByName = text(g.decided_by_name, 120);
          if (e.remoteStatus === g.status && e.decidedAt === decidedAt && e.decidedByName === decidedByName) continue;
          Object.assign(e, { remoteStatus: g.status, decidedAt, decidedByName, statusCheckedAt: new Date().toISOString() });
          // A conflict that Qalbi has since cleared (the decision was undone) may be sent again.
          if ((e.sync === 'conflict' && g.status === 'pending' && !e.orphan) || (g.status === 'withdrawn' && !e.want && e.sync === 'sent' && e.body)) requeued++;
          if (e.sync === 'conflict' && g.status === 'pending' && !e.orphan) Object.assign(e, { sync: 'queued', want: 'put', stuckKey: '', attempts: 0, nextAttemptAt: new Date().toISOString(), error: '' });
          // Withdrawn in Qalbi while the radar still allocates it (e.g. a removal that was undone): PUT reopens it as pending.
          if (g.status === 'withdrawn' && !e.want && e.sync === 'sent' && e.body) Object.assign(e, { sync: 'queued', want: 'put', pendingKey: keyOf(e.body), attempts: 0, nextAttemptAt: new Date().toISOString(), error: '' });
          updated++;
        }
      });
    }
    return { updated, failed, requeued };
  }

  /** Pull cases, send the outbox, read decisions back. Used at start-up, every 15 minutes and by «تحديث من قلبي». */
  async function syncAll({ force = false } = {}) {
    if (!config().on) return { on: false };
    const pull = await pullCases();
    const sent = await flush({ force });
    const statuses = await refreshStatuses();
    if (statuses.requeued) await flush({ force: true });
    return { on: true, pull, sent, statuses };
  }

  /** Marks a refused or failed grant to be tried again now (a deliberate action by the team). */
  async function retry(radarId) {
    const found = await mutateDb(db => {
      const e = db.qalbiGrants?.[radarId];
      if (!e || e.orphan || !['failed', 'blocked'].includes(e.sync)) return false;
      const op = e.want || e.blockedOp || 'put';
      Object.assign(e, { want: op, blockedOp: '', pendingKey: op === 'delete' ? '' : keyOf(e.body), sync: 'queued', stuckKey: '', attempts: 0, nextAttemptAt: new Date().toISOString(), error: '' });
      return true;
    });
    if (found) await flush({ force: true });
    return found;
  }

  let timers = [];
  function start() {
    if (!config().on || timers.length) return false;
    const safe = fn => () => fn().catch(error => log.error('qalbi_sync_failed', { error }));
    const t0 = setTimeout(safe(() => syncAll()), 5_000);
    const t1 = setInterval(safe(() => syncAll()), PULL_INTERVAL_MS);
    const t2 = setInterval(safe(() => flush()), FLUSH_INTERVAL_MS);
    timers = [t0, t1, t2];
    for (const t of timers) t.unref?.();
    log.info('qalbi_link_started', { pullEveryMinutes: PULL_INTERVAL_MS / 60000 });
    return true;
  }
  function stop() { for (const t of timers) { clearTimeout(t); clearInterval(t); } timers = []; }

  return { pullCases, flush, refreshStatuses, syncAll, retry, start, stop, idle: () => flushing || Promise.resolve() };
}

// ---------- 3. SSO ----------

const B64URL = /^[A-Za-z0-9_-]+$/;
function createNonceStore(limit = 50_000) {
  const seen = new Map();
  return {
    /** Records the nonce; false if it was already used and has not expired yet. */
    use(nonce, expiresAtMs, nowMs = Date.now()) {
      for (const [n, until] of seen) if (until <= nowMs) seen.delete(n);
      if (seen.has(nonce)) return false;
      if (seen.size >= limit) seen.delete(seen.keys().next().value);
      seen.set(nonce, expiresAtMs);
      return true;
    },
    size: () => seen.size,
  };
}

/** Verifies an SSO token. Returns { ok:true, claims } or { ok:false, reason }. The nonce is used up on success. */
function verifySsoToken(token, secret, nonces, nowMs = Date.now()) {
  const raw = String(token || '');
  if (!secret || raw.length > 4096) return { ok: false, reason: 'malformed' };
  const parts = raw.split('.');
  if (parts.length !== 2 || !B64URL.test(parts[0]) || !B64URL.test(parts[1])) return { ok: false, reason: 'malformed' };
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest();
  const given = Buffer.from(parts[1], 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return { ok: false, reason: 'signature' };
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'malformed' }; }
  if (!ws.isPlainObject(claims)) return { ok: false, reason: 'malformed' };
  const exp = Number(claims.exp), nowS = Math.floor(nowMs / 1000);
  if (!Number.isFinite(exp)) return { ok: false, reason: 'malformed' };
  if (nowS > exp + SSO_SKEW_S) return { ok: false, reason: 'expired' };
  if (exp - nowS > SSO_MAX_LIFETIME_S) return { ok: false, reason: 'lifetime' };
  const nonce = String(claims.nonce || '');
  if (!B64URL.test(nonce) || nonce.length < 16 || nonce.length > 128) return { ok: false, reason: 'malformed' };
  const sub = text(claims.sub, 80);
  if (!sub) return { ok: false, reason: 'malformed' };
  if (!nonces.use(nonce, (exp + SSO_SKEW_S) * 1000, nowMs)) return { ok: false, reason: 'replay' };
  return { ok: true, claims: { sub, name: text(claims.name, 100) || 'عضو فريق قلبي', role: text(claims.role, 40) } };
}

/** Builds a token the way the Qalbi side does (used by tests and local tools). */
function signSsoToken(claims, secret) {
  const head = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${head}.${crypto.createHmac('sha256', secret).update(head).digest('base64url')}`;
}

module.exports = {
  config, loginUrl, safeNext, fetchMonthSummary, normalizeCase, applyCases, keepLockedFields, LOCKED_FIELDS, STATE_LABEL,
  desiredGrants, reconcile, assertDecidedUnchanged, grantView, statusView, createSync, backoff,
  createNonceStore, verifySsoToken, signSsoToken,
};
