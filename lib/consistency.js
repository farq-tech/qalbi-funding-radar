'use strict';
// «سلامة الأرقام» في المرصد: every amount the team entered is checked against the rule it must follow, and every
// figure Qalbi sent is checked against its parts and against what the radar sent it. Read-only: nothing is changed;
// the result is a list for the team (Today page card) and a count in the hourly log.

const { allocatedOf } = require('./gifts');

const SUBMITTED = ['تم التقديم', 'قيد المراجعة', 'مقبول', 'مرفوض'];
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round2 = n => Math.round(n * 100) / 100;
const sar = n => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ريال`;

/** Runs every check on the workspace. donors: [{ id, 'الجهة' }]. Returns { at, issues, errors, warnings }. */
function checkConsistency({ db = {}, donors = [], now = new Date() } = {}) {
  const issues = [];
  const add = (level, area, text, href = '') => issues.push({ level, area, text, href });

  // 1. Applications: requested ≥ approved ≥ received, amounts only where the outcome allows them, dates in order.
  const donorName = new Map(donors.map(d => [String(d.id), d['الجهة'] || '']));
  const applications = [
    ...Object.entries(db.applications || {}).map(([id, r]) => ({ r, name: donorName.get(String(id)) || 'جهة', href: `/organization.html?id=${encodeURIComponent(id)}` })),
    ...Object.entries(db.opportunityApplications || {}).map(([id, r]) => ({ r, name: 'فرصة مرصودة', href: `/opportunities.html#auto-${encodeURIComponent(id)}` })),
    ...(db.manualOpportunities || []).map(r => ({ r, name: r.sourceName || r.title || 'فرصة', href: `/opportunities.html#manual-${encodeURIComponent(r.id)}` })),
  ];
  for (const { r, name, href } of applications) {
    if (!r || typeof r !== 'object') continue;
    const req = num(r.requestedAmount), ok = num(r.approvedAmount), got = num(r.receivedAmount);
    if (ok !== null && got !== null && got > ok) add('error', 'الطلبات', `${name}: المستلم ${sar(got)} أكبر من المعتمد ${sar(ok)}.`, href);
    if (req !== null && ok !== null && ok > req) add('warning', 'الطلبات', `${name}: المعتمد ${sar(ok)} أكبر من المطلوب ${sar(req)}؛ تأكد من الرقمين.`, href);
    if (r.status === 'مرفوض' && ((ok || 0) > 0 || (got || 0) > 0)) add('error', 'الطلبات', `${name}: الطلب «مرفوض» وعليه مبلغ معتمد أو مستلم.`, href);
    if (got !== null && got > 0 && r.status !== 'مقبول') add('error', 'الطلبات', `${name}: سُجّل مبلغ مستلم ${sar(got)} والطلب ليس «مقبول».`, href);
    if (r.status === 'مقبول' && ok === null) add('warning', 'الطلبات', `${name}: الطلب «مقبول» بلا مبلغ معتمد؛ لن يدخل في مجاميع التقارير.`, href);
    if (SUBMITTED.includes(r.status) && r.date && r.decisionDate && r.decisionDate < r.date) add('error', 'الطلبات', `${name}: تاريخ القرار ${r.decisionDate} قبل تاريخ التقديم ${r.date}.`, href);
  }

  // 2. Gifts: allocations within the amount and on needs that exist; a received gift has its date; a pledge funds nothing.
  const needIds = new Set((db.needs || []).map(n => String(n.id)));
  for (const g of db.gifts || []) {
    const who = g.donorName || 'تبرع', href = '/gifts.html';
    const used = allocatedOf(g);
    if (g.restriction !== 'احتياج' && round2(used) > round2(g.amount)) add('error', 'التبرعات المقيدة', `${who}: خُصص ${sar(used)} من تبرع مبلغه ${sar(g.amount)}.`, href);
    if (g.status === 'مستلم' && !g.receivedAt) add('error', 'التبرعات المقيدة', `${who}: تبرع مستلم بلا تاريخ استلام؛ لن يُرسل إلى قلبي.`, href);
    if (g.status !== 'مستلم' && (g.allocations || []).length) add('error', 'التبرعات المقيدة', `${who}: تبرع متعهد به وعليه تخصيصات.`, href);
    if (g.restriction === 'احتياج' && !needIds.has(String(g.needId))) add('error', 'التبرعات المقيدة', `${who}: الاحتياج المخصص له التبرع لم يعد موجودًا.`, href);
    for (const a of g.allocations || []) if (!needIds.has(String(a.needId))) add('error', 'التبرعات المقيدة', `${who}: تخصيص ${sar(a.amount)} على احتياج لم يعد موجودًا.`, href);
    for (const a of g.allocations || []) if (!(a.amount > 0)) add('error', 'التبرعات المقيدة', `${who}: تخصيص بمبلغ صفر أو سالب.`, href);
  }

  // 3. Qalbi cases as pulled: the remaining amount is goal − raised, and approved grants are inside what was raised.
  const grants = Object.values(db.qalbiGrants && typeof db.qalbiGrants === 'object' ? db.qalbiGrants : {});
  for (const n of db.needs || []) {
    const q = n?.qalbi;
    if (!q?.code) continue;
    const href = `/needs.html?case=${encodeURIComponent(n.id)}#qalbi-cases`;
    const goal = num(q.goal), raised = num(q.raised), remaining = num(q.remaining), approved = num(q.approvedGrants);
    if (goal !== null && raised !== null && remaining !== null && round2(remaining) !== round2(Math.max(0, goal - raised))) add('error', 'حالات قلبي', `${q.code}: المتبقي ${sar(remaining)} والمطلوب ${sar(goal)} ناقص المجموع ${sar(raised)} يساوي ${sar(Math.max(0, goal - raised))}.`, href);
    if (approved !== null && raised !== null && approved > raised) add('error', 'حالات قلبي', `${q.code}: المنح المعتمدة ${sar(approved)} أكبر من مجموع الحالة ${sar(raised)}.`, href);
    // 4. Both systems: what Qalbi says it approved for this case equals the radar's grants it approved, once nothing is waiting to be sent.
    const mine = grants.filter(e => String(e.needId) === String(n.id) || (!e.needId && e.caseCode === q.code));
    if (approved !== null && !mine.some(e => e.want)) {
      const sent = round2(mine.filter(e => e.remoteStatus === 'approved').reduce((s, e) => s + (num(e.amount) || 0), 0));
      if (sent !== round2(approved)) add('warning', 'الربط مع قلبي', `${q.code}: قلبي تعرض منحًا معتمدة ${sar(approved)}، والمعتمد من منح المرصد ${sar(sent)}. يتطابقان بعد المزامنة التالية؛ إن بقي الفرق فراجع إدارة قلبي.`, href);
    }
  }
  for (const e of grants) if (['conflict', 'blocked'].includes(e.sync)) add('warning', 'الربط مع قلبي', `منحة ${sar(e.amount || 0)} للحالة ${e.caseCode || ''}: ${e.error || 'لم تتطابق مع قلبي'}.`, '/needs.html#qalbi-cases');

  const errors = issues.filter(i => i.level === 'error').length;
  return { at: now.toISOString(), issues, errors, warnings: issues.length - errors };
}

module.exports = { checkConsistency };
