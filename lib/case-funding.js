'use strict';
/**
 * Applications against one case (a Qalbi need): every application is linked to a case, the money asked from funders
 * does not exceed what the case still needs unless a named person decides otherwise, and money received is proven,
 * lowers the remaining amount, goes to Qalbi, and alerts the other open applications for the same case.
 *
 * Three kinds of application record share these rules:
 *   donor  db.applications[donorId]          (a directory funder)
 *   auto   db.opportunityApplications[id]    (an opportunity the monitor found)
 *   manual db.manualOpportunities[i]         (an opportunity the team recorded)
 */
const clean = value => String(value ?? '').trim();
const num = value => { const n = Number(value); return value === '' || value === null || value === undefined || !Number.isFinite(n) ? null : n; };
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(clean(value));
const sar = n => `${Math.round(n).toLocaleString('en-US')} ريال`;

// A request is open while the funder may still pay: being prepared, sent, under review, or approved and not fully received.
const LINK_REQUIRED = new Set(['قيد التجهيز', 'تم التقديم', 'قيد المراجعة', 'مقبول']);
const OPEN = new Set(['قيد التجهيز', 'تم التقديم', 'قيد المراجعة', 'مقبول']);

function records(db, names = {}) {
  const out = [];
  for (const [id, r] of Object.entries(db.applications || {})) out.push({ key: `donor-${id}`, kind: 'donor', id, funder: r?.funderName || names.donor?.(id) || `جهة ${id}`, r });
  for (const [id, r] of Object.entries(db.opportunityApplications || {})) out.push({ key: `auto-${id}`, kind: 'auto', id, funder: r?.funderName || names.auto?.(id) || 'فرصة مرصودة', r });
  for (const r of db.manualOpportunities || []) out.push({ key: `manual-${r.id}`, kind: 'manual', id: String(r.id), funder: r.sourceName || r.title || 'فرصة مسجلة', r });
  return out;
}
/** What a funder may still pay on this request: approved minus received once approved, else the amount asked. */
function outstanding(r) {
  if (!OPEN.has(r.status)) return 0;
  const received = num(r.receivedAmount) || 0;
  if (r.status === 'مقبول') return Math.max(0, (num(r.approvedAmount) ?? num(r.requestedAmount) ?? 0) - received);
  return Math.max(0, num(r.requestedAmount) || 0);
}
/** Money received on this request that Qalbi has not yet counted (its grant is not approved there). */
function unconfirmedReceipt(db, key, r) {
  const got = num(r.receivedAmount) || 0;
  if (!got) return 0;
  const grant = db.qalbiGrants?.[grantId(key)];
  return grant?.remoteStatus === 'approved' ? 0 : got;
}
const STALE_MS = 6 * 60 * 60 * 1000;
const grantId = key => `r-${key}`.slice(0, 80);

/** The case's figures: Qalbi's remaining, money received here not yet counted there, open asks, and what is left. */
function caseSummary(db, needId, names) {
  const need = (db.needs || []).find(n => String(n.id) === String(needId));
  if (!need) return null;
  const base = num(need.qalbi?.remaining) ?? num(need.requiredAmount) ?? num(need['المبلغ المطلوب']);
  const linked = records(db, names).filter(x => String(x.r?.needId || '') === String(needId));
  const receivedHere = linked.reduce((s, x) => s + unconfirmedReceipt(db, x.key, x.r), 0);
  const remaining = base === null ? null : Math.max(0, base - receivedHere);
  const committed = linked.reduce((s, x) => s + outstanding(x.r), 0);
  // Review item 39: the remaining amount comes from the last good Qalbi pull; past 6 hours (24 missed pulls) it may be out of date.
  const okAt = Date.parse(db.qalbiLink?.lastPullOkAt || '');
  const stale = Boolean(need.qalbi) && (!Number.isFinite(okAt) || Date.now() - okAt > STALE_MS);
  return {
    needId: String(need.id), name: need.name || need.qalbi?.title || '', code: need.qalbi?.code || '',
    base, receivedHere, remaining, committed, overCommitted: remaining !== null && committed > remaining,
    stale, qalbiUpdatedAt: need.qalbi ? (db.qalbiLink?.lastPullOkAt || need.qalbi.syncedAt || '') : '',
    applications: linked.map(x => ({ key: x.key, kind: x.kind, id: x.id, funder: x.funder, status: x.r.status || '', requested: num(x.r.requestedAmount), approved: num(x.r.approvedAmount), received: num(x.r.receivedAmount), receivedOn: x.r.receivedOn || '', open: OPEN.has(x.r.status), override: x.r.capOverride || null })),
  };
}

/**
 * Checks one application's next state before it is saved. Returns '' when it may be saved, else an Arabic reason.
 * `next` already holds the merged record; `key` is `${kind}-${id}`.
 */
function guard(db, key, next, names) {
  const status = clean(next.status);
  const needId = clean(next.needId);
  if (LINK_REQUIRED.has(status) && !needId) return 'اربط الطلب بالحالة أو المشروع الذي يخدمه قبل تجهيزه أو تقديمه.';
  if (needId && !(db.needs || []).some(n => String(n.id) === needId)) return 'الحالة المرتبطة غير موجودة؛ حدّث قائمة الحالات ثم أعد المحاولة.';
  const received = num(next.receivedAmount) || 0;
  if (received > 0) {
    if (!needId) return 'لا يُسجّل مبلغ مستلم قبل ربط الطلب بحالة.';
    if (!isDay(next.receivedOn)) return 'سجّل تاريخ استلام المبلغ.';
    const doc = (db.documents || []).find(d => String(d.id) === clean(next.receiptDocumentId));
    if (!doc) return 'إثبات الاستلام إلزامي: ارفع إشعار التحويل أو سند القبض في «الوثائق» ثم اختره هنا.';
    const approved = num(next.approvedAmount);
    if (approved !== null && received > approved) return `المبلغ المستلم (${sar(received)}) أكبر من المبلغ المعتمد (${sar(approved)}).`;
  }
  if (!needId || !OPEN.has(status)) return '';
  // The cap is checked when this request asks for more than before (a new ask, a higher amount, a newly linked case);
  // recording money received or lowering an ask is never blocked by the other requests of the case.
  const before = records(db, names).find(x => x.key === key)?.r;
  if (before && clean(before.needId) === needId && outstanding(next) <= outstanding(before)) return '';
  const summary = caseSummary({ ...db, ...replaceRecord(db, key, next) }, needId, names);
  if (!summary || summary.remaining === null || !summary.overCommitted) return '';
  const o = next.capOverride;
  if (o && clean(o.by) && clean(o.reason)) return '';
  return `مجموع المطلوب في الطلبات المفتوحة لهذه الحالة (${sar(summary.committed)}) يتجاوز المتبقي منها (${sar(summary.remaining)}). خفّض المبلغ، أو سجّل قرار التجاوز باسم من اتخذه وسببه.${summary.stale ? ' تنبيه: أرقام قلبي لم تتحدث منذ أكثر من 6 ساعات، فقد يكون المتبقي الفعلي مختلفًا؛ حدّث بيانات قلبي ثم أعد المحاولة.' : ''}`;
}
/** A shallow copy of the workspace parts that hold `key`, with `next` in its place. */
function replaceRecord(db, key, next) {
  const [kind, ...rest] = key.split('-'), id = rest.join('-');
  if (kind === 'donor') return { applications: { ...(db.applications || {}), [id]: next } };
  if (kind === 'auto') return { opportunityApplications: { ...(db.opportunityApplications || {}), [id]: next } };
  return { manualOpportunities: (db.manualOpportunities || []).map(r => String(r.id) === id ? next : r) };
}

/** The receipt fields as sent by the form, validated lightly; the guard checks them against the workspace. */
function receiptFields(body, old = {}) {
  const out = {};
  if (Object.hasOwn(body, 'needId')) out.needId = clean(body.needId).slice(0, 80);
  if (Object.hasOwn(body, 'receivedOn')) { if (body.receivedOn && !isDay(body.receivedOn)) return { error: 'تاريخ الاستلام غير صالح.' }; out.receivedOn = clean(body.receivedOn); }
  if (Object.hasOwn(body, 'receiptDocumentId')) out.receiptDocumentId = clean(body.receiptDocumentId).slice(0, 80);
  if (body.capOverride && typeof body.capOverride === 'object') {
    const by = clean(body.capOverride.by).slice(0, 100), reason = clean(body.capOverride.reason).slice(0, 500);
    out.capOverride = by && reason ? { by, reason, at: new Date().toISOString() } : null;
  } else if (Object.hasOwn(body, 'capOverride') && !body.capOverride) out.capOverride = null;
  else if (old.capOverride) out.capOverride = old.capOverride;
  return { values: out };
}

/** Receipts that Qalbi should hold as grants: one per application with received money, a case code and a proof. */
function receiptGrants(db, names) {
  const needs = new Map((db.needs || []).filter(n => n?.qalbi?.code).map(n => [String(n.id), n]));
  const out = [];
  for (const x of records(db, names)) {
    const r = x.r || {}, amount = num(r.receivedAmount) || 0, need = needs.get(clean(r.needId));
    if (!(amount > 0) || !need || !isDay(r.receivedOn) || !clean(r.receiptDocumentId)) continue;
    out.push({ radarId: grantId(x.key), key: x.key, needId: String(need.id), caseCode: need.qalbi.code, amount, funder: x.funder, receivedOn: r.receivedOn, reference: clean(r.reference) });
  }
  return out;
}

/**
 * Alerts for the other open applications of a case once money was received on it: the remaining amount changed,
 * so what they ask may now be too much. One alert per open application.
 */
function receiptAlerts(db, names) {
  const byNeed = new Map();
  for (const x of records(db, names)) { const id = clean(x.r?.needId); if (id) byNeed.set(id, [...(byNeed.get(id) || []), x]); }
  const alerts = [];
  for (const [needId, list] of byNeed) {
    const receipts = list.filter(x => (num(x.r.receivedAmount) || 0) > 0 && isDay(x.r.receivedOn));
    if (!receipts.length) continue;
    const summary = caseSummary(db, needId, names);
    if (!summary) continue;
    const last = receipts.sort((a, b) => clean(b.r.receivedOn).localeCompare(clean(a.r.receivedOn)))[0];
    for (const x of list.filter(y => y.key !== last.key && OPEN.has(y.r.status) && (num(y.r.receivedAmount) || 0) === 0)) {
      const asked = outstanding(x.r);
      alerts.push({
        key: x.key, needId, caseName: summary.name, code: summary.code, funder: x.funder, asked,
        tone: summary.remaining !== null && asked > summary.remaining ? 'urgent' : 'warn',
        text: `استلمت الحالة ${summary.code || summary.name} ${sar(num(last.r.receivedAmount))} من ${last.funder} في ${last.r.receivedOn}. المتبقي الآن ${summary.remaining === null ? 'غير معروف' : sar(summary.remaining)}${asked ? `، وهذا الطلب يطلب ${sar(asked)}` : ''}. راجع المبلغ المطلوب أو أبلغ الجهة.`,
      });
    }
  }
  return alerts;
}

module.exports = { OPEN, LINK_REQUIRED, records, outstanding, caseSummary, guard, receiptFields, receiptGrants, receiptAlerts, grantId };
