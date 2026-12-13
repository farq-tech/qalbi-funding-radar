'use strict';
/**
 * «متابعة العمليات»: what the oversight account reads.
 *   activity  every recorded change, newest first, with who made it (or «النظام» for the monitor's own runs)
 *   grants    each request to a funder: its case, stage, amounts, how long it has been in its stage, its path so far
 *   missed    opportunities whose recorded deadline passed while we had not sent a request
 * Nothing here is estimated: a request without a date, or an opportunity without a recorded deadline, is reported
 * as such and never counted as late or missed.
 */
const focus = require('./focus');
const caseFunding = require('./case-funding');

const clean = v => String(v ?? '').trim();
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(clean(v));
const day = v => clean(v).slice(0, 10);
const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const SENT = new Set(['تم التقديم', 'قيد المراجعة', 'مقبول', 'مرفوض']);
const STAGE_ORDER = ['يحتاج تحقق', 'مرصودة', 'تم التحقق', 'قيد التجهيز', 'تم التقديم', 'قيد المراجعة', 'مقبول', 'مرفوض'];
const ACTIVITY_TYPES = {
  'donor-application': 'طلب لجهة', 'monitored-opportunity': 'طلب على فرصة مرصودة', 'monitor-change': 'تغيير رصده المرصد', 'funder-directory': 'دليل الجهات', 'manual-opportunity': 'فرصة مسجلة', donor: 'جهة',
  need: 'حالة أو مشروع', document: 'وثيقة', task: 'مهمة', gift: 'تبرع', partner: 'شركة أو متبرع', backup: 'نسخة احتياطية',
  'source-review': 'مراجعة مصدر', 'fit-review': 'حسم الملاءمة', profile: 'ملف الجمعية', submission: 'ملف تقديم',
};

function recordOf(db, kind, id) {
  if (kind === 'donor') return db.applications?.[String(id)] || null;
  if (kind === 'auto') return db.opportunityApplications?.[String(id)] || null;
  return (db.manualOpportunities || []).find(o => String(o.id) === String(id)) || null;
}

/** The request's path so far, oldest first: stage changes and money, each with its date and who recorded it. */
function timeline(record) {
  const out = [];
  for (const h of [...(record?.history || [])].reverse()) {
    const c = h.changes || {};
    const parts = [];
    if (c.status) parts.push({ field: 'المرحلة', from: c.status.from, to: c.status.to });
    if (c.needId) parts.push({ field: 'الحالة المرتبطة', from: c.needId.from ? 'سابقة' : '', to: c.needId.to ? 'رُبطت' : 'أُلغي الربط' });
    for (const [k, label] of [['approvedAmount', 'المعتمد'], ['receivedAmount', 'المستلم']]) if (c[k]) parts.push({ field: label, from: c[k].from, to: c[k].to });
    if (c.receivedOn) parts.push({ field: 'تاريخ الاستلام', from: c.receivedOn.from, to: c.receivedOn.to });
    if (parts.length) out.push({ at: h.at, by: h.by || '', parts });
  }
  return out;
}

function grantsProgress({ db, donors, monitored, today }) {
  const needs = new Map((db.needs || []).map(n => [String(n.id), n]));
  return focus.collectApplications({ donors, db, monitored }).map(a => {
    const r = recordOf(db, a.kind, a.id) || {};
    const path = timeline(r);
    const lastStage = [...path].reverse().find(p => p.parts.some(x => x.field === 'المرحلة'));
    const stageSince = lastStage ? day(lastStage.at) : isDay(r.date) ? r.date : '';
    const need = needs.get(clean(r.needId));
    const qalbi = db.qalbiGrants?.[caseFunding.grantId(a.key)];
    return {
      key: a.key, kind: a.kind, funder: a.funder, title: a.title, href: a.href, status: a.status, stage: a.stage,
      owner: a.owner, sentOn: a.date, decisionDate: a.decisionDate,
      caseName: need ? need.name || need.qalbi?.title || '' : '', caseCode: need?.qalbi?.code || '',
      requested: a.requested, approved: a.approved, received: a.received, receivedOn: isDay(r.receivedOn) ? r.receivedOn : '',
      qalbiStatus: qalbi?.remoteStatus || '', stageSince, daysInStage: stageSince ? days(stageSince, today) : null,
      lastChange: path.length ? { at: path.at(-1).at, by: path.at(-1).by } : null, timeline: path,
    };
  }).sort((x, y) => STAGE_ORDER.indexOf(y.status) - STAGE_ORDER.indexOf(x.status) || clean(y.lastChange?.at).localeCompare(clean(x.lastChange?.at)));
}

/** Opportunities whose recorded deadline passed without a request sent. */
function missedOpportunities({ db, donors, monitored, today }) {
  const missed = [], undated = { auto: 0, manual: 0 };
  const statusOf = r => clean(r?.status);
  const push = (o) => { if (!SENT.has(o.status)) missed.push({ ...o, status: o.status || 'لم يُفتح طلب', daysAvailable: isDay(o.firstSeen) && o.firstSeen <= o.deadline ? days(o.firstSeen, o.deadline) : null, daysAgo: days(o.deadline, today) }); };
  for (const o of monitored) {
    if (!isDay(o.deadline)) { undated.auto++; continue; }
    if (o.deadline >= today) continue;
    push({ kind: 'auto', title: o.title, funder: o.sourceName || '', deadline: o.deadline, firstSeen: day(o.firstSeen), status: statusOf(db.opportunityApplications?.[o.id]), href: `/opportunities.html#auto-${o.id}`, url: o.opportunityUrl || o.sourceUrl || '' });
  }
  for (const o of db.manualOpportunities || []) {
    if (!isDay(o.deadline)) { undated.manual++; continue; }
    if (o.deadline >= today) continue;
    push({ kind: 'manual', title: o.title, funder: o.sourceName || '', deadline: o.deadline, firstSeen: day(o.createdAt), status: statusOf(o), href: `/opportunities.html#manual-${o.id}`, url: o.opportunityUrl || o.sourceUrl || '' });
  }
  for (const d of donors) {
    const deadline = clean(d['الموعد النهائي']);
    if (!isDay(deadline) || deadline >= today) continue;
    push({ kind: 'donor', title: d['الجهة'], funder: d['الجهة'], deadline, firstSeen: '', status: statusOf(db.applications?.[String(d.id)]), href: `/organization.html?id=${d.id}`, url: d['رابط الموقع الرسمي'] || '' });
  }
  missed.sort((a, b) => b.deadline.localeCompare(a.deadline));
  return { items: missed, undated };
}

function operationsView({ db, donors = [], monitored = [], today, events = null, eventsTotal = null }) {
  // Review item 35: the full history from the append-only log when given (newest first), else the workspace window.
  const activity = (events || db.activity || []).map(e => ({ at: e.at, by: e.by || 'النظام', type: e.type || '', typeLabel: ACTIVITY_TYPES[e.type] || e.type || '', action: e.action || '', summary: e.summary || '', id: e.id ?? '' }));
  const grants = grantsProgress({ db, donors, monitored, today });
  const missed = missedOpportunities({ db, donors, monitored, today });
  const people = [...new Set(activity.map(a => a.by))];
  return {
    today, activity, people, grants, missed,
    counts: {
      activity: eventsTotal ?? activity.length, grants: grants.length, open: grants.filter(g => ['قيد التجهيز', 'تم التقديم', 'قيد المراجعة'].includes(g.status)).length,
      accepted: grants.filter(g => g.status === 'مقبول').length, rejected: grants.filter(g => g.status === 'مرفوض').length, missed: missed.items.length,
    },
  };
}

module.exports = { operationsView, grantsProgress, missedOpportunities, timeline, ACTIVITY_TYPES };
