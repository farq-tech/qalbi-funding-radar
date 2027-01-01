'use strict';
/**
 * «اليوم» and everything that turns the radar from a directory into a decision. Nothing here is guessed: every step,
 * match, alert and date comes from what is recorded (the official-site study, the team's own records, Qalbi's cases,
 * the document register). When something is unknown it is left out, never filled in.
 *
 *   fitOf            how well a funder suits Qalbi, with the reasons («تموّل العلاج»، «بابها مفتوح»…)
 *   collectApplications / pipeline   every application in one list, by stage: مجهّز ← مُرسل ← قيد المراجعة ← مقبول/مرفوض
 *   todaySteps       three to five steps, the closest to money first
 *   caseMatches      for each Qalbi case still collecting, the funders that fund treatment or health
 *   caseLetter       a request letter for one case and one funder, without anything that identifies the patient
 *   documentAlerts   documents expired or ending within 30 days, and how many funders ask for them
 *   calendar         dated events of the next 90 days, plus the cycles funders announce without a date
 *   monthlyLine      one sentence: applied, accepted, received, cases funded, this month
 */

const { expectedWindows } = require('./expected-windows');
const { isAnnouncer, siteName } = require('./grant-hubs');
const SUBMITTED = ['تم التقديم', 'قيد المراجعة', 'مقبول', 'مرفوض'];
const STAGES = [
  { key: 'preparing', label: 'مجهّز', statuses: ['قيد التجهيز', 'تم التحقق'] },
  { key: 'sent', label: 'مُرسَل', statuses: ['تم التقديم'] },
  { key: 'review', label: 'قيد المراجعة', statuses: ['قيد المراجعة'] },
  { key: 'accepted', label: 'مقبول', statuses: ['مقبول'] },
  { key: 'rejected', label: 'مرفوض', statuses: ['مرفوض'] },
];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const MONITOR_STUCK = 3;
const CHANNEL = { portal: 'بوابة الجهة', form: 'نموذج الجهة', email: 'البريد الإلكتروني', letter: 'خطاب رسمي' };

const clean = v => String(v ?? '').trim();
const isDay = v => /^20\d{2}-\d{2}-\d{2}$/.test(clean(v));
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const days = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const sar = n => `${Math.round(n).toLocaleString('en-US')} ريال`;
const inDays = n => (n === 0 ? 'اليوم' : n === 1 ? 'غدًا' : n < 0 ? `منذ ${-n} يوم` : n === 2 ? 'بعد يومين' : n <= 10 ? `بعد ${n} أيام` : `بعد ${n} يومًا`);
const counted = (n, one, two, few, many) => (n === 1 ? `${one} واحدة` : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
const siteKey = url => { try { const u = new URL(url); return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, ''); } catch { return ''; } };
const stageOf = status => STAGES.find(s => s.statuses.includes(status))?.key || '';

const REVIEW_LEVELS = ['high', 'medium', 'low', 'none'];
/** How well a funder suits Qalbi. level: high | medium | low | unknown. Reasons are short and come from the record.
 *  A team decision (review) settles the level; the evidence-based reasons stay visible beside it. */
function fitOf({ study, standing, donor = {}, kit, review = null, gate = null }) {
  const out = fitFromEvidence({ study, standing, donor, kit });
  let fit = out;
  if (review && REVIEW_LEVELS.includes(review.level)) {
    const level = review.level === 'none' ? 'low' : review.level;
    const label = review.level === 'none' ? 'لا تناسب · قرار الفريق' : `${{ high: 'ملاءمة عالية', medium: 'ملاءمة متوسطة', low: 'ملاءمة ضعيفة' }[level]} · قرار الفريق`;
    const score = { high: 70, medium: 45, low: 10 }[level] - (review.level === 'none' ? 30 : 0);
    fit = { ...out, score, level, label, evidenceLevel: out.level, review: { level: review.level, note: clean(review.note), by: clean(review.by), at: clean(review.at) } };
  }
  return gateFit(fit, gate);
}
/**
 * The high-fit gate: «ملاءمة عالية» only when the official site shows all three conditions (funds treatment or health,
 * accepts a Riyadh charity serving the kingdom, applying open or seasonal with a known channel) and the directory does
 * not contradict the site. Otherwise the level drops to medium and the unmet conditions are named.
 */
function gateFit(fit, gate) {
  if (!gate) return fit;
  // An unverified funder never carries «ملاءمة عالية»: no team member has approved what the high level rests on.
  if (fit.level === 'high' && gate.verified === false) {
    const capped = gateFit(fit, { ...gate, verified: undefined });
    return { ...capped, level: 'medium', label: 'ملاءمة متوسطة', score: Math.min(capped.score, 59), cappedFrom: 'high', unverified: true };
  }
  const conflict = (gate.conflicts || []).length > 0;
  const cautions = [...(fit.cautions || []), ...(conflict ? ['تعارض بين الدليل والموقع الرسمي'] : [])];
  if (fit.level !== 'high' || (gate.met && !conflict)) return { ...fit, cautions, conflict, unmet: gate.unmet || [] };
  const label = fit.review ? 'ملاءمة متوسطة · قرار الفريق بانتظار الشروط' : 'ملاءمة متوسطة';
  return { ...fit, level: 'medium', label, score: Math.min(fit.score, 59), cautions: [...cautions, ...(gate.unmet || [])], conflict, unmet: gate.unmet || [], cappedFrom: 'high' };
}
/** «ابدأ بهذه الجهات»: the five best-fitting funders we have not applied to yet, each with why it fits and where it stands. */
function shortlist(funders = [], apps = [], limit = 5) {
  const busy = new Set(apps.map(a => clean(a.funder).replace(/\s+/g, ' ')));
  const rank = { apply: 0, closed: 2, contact: 1, nosite: 3 };
  return funders
    .filter(f => ['high', 'medium'].includes(f.fit?.level) && !f.fit.conflict && !f.scope?.excludesRiyadh && !busy.has(clean(f.name).replace(/\s+/g, ' ')))
    .sort((a, b) => b.fit.score - a.fit.score || (rank[a.standing?.key] ?? 4) - (rank[b.standing?.key] ?? 4))
    .slice(0, limit)
    .map(f => ({ id: f.id, name: f.name, fit: f.fit.level, fitLabel: f.fit.label, why: (f.fit.reasons || []).slice(0, 3).join(' · '), standing: f.standing?.label || '', next: f.standing?.next || '', verified: f.verification?.verified === true }));
}
/** Funders whose fit is still undecided, most promising first: a studied official site, a health hint, a monitored page. */
function reviewQueue(funders = [], limit = 12) {
  const rank = f => (f.study?.officialSite ? 4 : 0) + (f.tags?.health ? 3 : 0) + (f.study?.health === 'unclear' ? 1 : 0) + (f.monitor?.status === 'monitored' ? 1 : 0);
  const all = funders.filter(f => f.fit?.level === 'unknown').sort((a, b) => rank(b) - rank(a) || String(a.name).localeCompare(String(b.name), 'ar'));
  return { total: all.length, items: all.slice(0, limit).map(f => ({ id: f.id, name: f.name, site: f.study?.officialSite || f.monitor?.url || '', fundsWhat: clean(f.study?.fundsWhat).slice(0, 240), health: !!f.tags?.health })) };
}
function fitFromEvidence({ study, standing, donor = {}, kit }) {
  const reasons = [], cautions = [];
  let score = 0, evidence = false;
  // Only what the official site states counts as evidence; «unclear» everywhere leaves the fit undecided.
  if (study) {
    if (study.treatment === 'yes') { evidence = true; score += 40; reasons.push('تموّل العلاج'); }
    else if (study.health === 'yes') { evidence = true; score += 25; reasons.push('تدعم الصحة'); }
    else if (study.health === 'no') { evidence = true; score -= 25; cautions.push('موقعها لا يذكر الصحة'); }
    if (study.supportsCharities === 'yes') { evidence = true; score += 10; reasons.push('تدعم الجمعيات'); }
    else if (study.supportsCharities === 'no') { evidence = true; score -= 15; cautions.push('لا تدعم الجمعيات'); }
  }
  const relevance = clean(donor['ملاءمة قلبي']);
  if (/عالية|مرتفعة|مباشرة/.test(relevance)) { score += 15; evidence = true; if (!reasons.length) reasons.push('ملاءمة عالية بتقدير الفريق'); }
  if (clean(donor['الأولوية']) === 'أ') { score += 10; evidence = true; reasons.push('أولوية الفريق'); }
  const key = standing?.key;
  if (key === 'apply') { score += 20; reasons.push('بابها مفتوح'); }
  else if (key === 'closed') score += 5;
  if (kit?.kinds?.length) {
    if (kit.complete) { score += 10; reasons.push('وثائقك مكتملة لها'); }
    else if (kit.missing?.length === 1) score += 5;
  }
  const level = !evidence ? 'unknown' : score >= 60 ? 'high' : score >= 35 ? 'medium' : 'low';
  const label = { high: 'ملاءمة عالية', medium: 'ملاءمة متوسطة', low: 'ملاءمة ضعيفة', unknown: 'ملاءمة غير محسومة' }[level];
  return { score, level, label, reasons: reasons.slice(0, 4), cautions };
}

/** Every application the team recorded, from the three places it can live. */
function collectApplications({ donors = [], db = {}, monitored = [] }) {
  const out = [];
  const push = (kind, id, title, funder, r, href) => {
    if (!r) return;
    const stage = stageOf(r.status);
    if (!stage) return;
    out.push({
      key: `${kind}-${id}`, kind, id: String(id), title, funder, status: r.status, stage, href,
      owner: clean(r.owner), date: isDay(r.date) ? r.date : '', decisionDate: isDay(r.decisionDate) ? r.decisionDate : '',
      requested: num(r.requestedAmount), approved: num(r.approvedAmount), received: num(r.receivedAmount),
      reason: clean(r.rejectionReason), nextFollowup: isDay(r.nextFollowup) ? r.nextFollowup : '',
      receivedOn: isDay(r.receivedOn) ? r.receivedOn : '',
    });
  };
  for (const d of donors) push('donor', d.id, d['الجهة'], d['الجهة'], db.applications?.[String(d.id)], `/organization.html?id=${d.id}`);
  const byId = new Map(monitored.map(o => [o.id, o]));
  for (const [id, r] of Object.entries(db.opportunityApplications || {})) {
    // A recorded application stays counted even when its opportunity is no longer published (closed, rules changed,
    // or the monitor state could not be read): the money and decisions are the team's record, not the monitor's.
    const o = byId.get(id);
    const title = o?.title || clean(r.title) || clean(r.funderName) || 'فرصة مرصودة لم تعد منشورة';
    push('auto', id, title, o?.sourceName || clean(r.funderName) || title, r, `/applications.html#auto-${encodeURIComponent(id)}`);
  }
  for (const o of db.manualOpportunities || []) push('manual', o.id, o.title, o.sourceName || o.title, o, `/applications.html#manual-${o.id}`);
  return out;
}

function pipeline(apps) {
  const columns = STAGES.map(s => ({ key: s.key, label: s.label, items: apps.filter(a => a.stage === s.key).sort((a, b) => (b.date || '').localeCompare(a.date || '')) }));
  const total = k => apps.reduce((sum, a) => sum + (a[k] || 0), 0);
  return { columns, totals: { requested: total('requested'), approved: total('approved'), received: total('received') } };
}

/** Funders that fund treatment or health, ranked for one case. */
function caseMatches({ cases = [], funders = [] }) {
  // A funder whose directory row contradicts its official site is an alert, not a suggestion, until the team settles it.
  const pool = funders.filter(f => f.study && (f.study.treatment === 'yes' || f.study.health === 'yes') && f.study.supportsCharities !== 'no' && f.standing?.key !== 'nosite' && !f.fit?.conflict && f.study.riyadhOk !== 'no' && !f.scope?.excludesRiyadh && f.study.checkStatus !== 'failed')
    // Verified funders (a team member approved them) always come before unverified ones.
    .sort((a, b) => (b.verification?.verified === true) - (a.verification?.verified === true) || b.fit.score - a.fit.score)
    .filter((f, i, all) => { const site = siteKey(f.study.officialSite); return !site || all.findIndex(g => siteKey(g.study.officialSite) === site) === i; });
  return cases.map(c => ({
    caseId: c.id, code: c.qalbi.code, label: c.qalbi.categoryLabel || c.qalbi.groupLabel || 'حالة علاجية', remaining: c.qalbi.remaining, goal: c.qalbi.goal, urgent: c.qalbi.urgent, deadline: c.qalbi.deadline || '',
    funders: pool.slice(0, 6).map(f => ({ id: f.id, name: f.name, fit: f.fit, standing: f.standing?.key || '', channel: CHANNEL[f.study.channel] || '', applicationUrl: f.study.applicationUrl || f.study.officialSite || '', missing: f.missingLabels || [], verified: f.verification?.verified === true, unverifiedReasons: f.verification?.verified === true ? [] : (f.verification?.reasons || []).map(r => r.text), why: f.study.treatment === 'yes' ? 'تموّل علاج المرضى' : 'تدعم البرامج الصحية' })),
  }));
}

/**
 * A request letter for one case to one funder. Only recorded facts; what the team must add is in [brackets].
 * The ask comes first and is the same figure as the application file's budget (`requested`, which may be below the
 * remaining when the funder publishes a lower reference value; the difference is then said to come from elsewhere).
 * `attachments`, when given, are the files this funder asks for; otherwise every ready document is listed.
 */
/** What the funder says it funds, only when sourced (official page + date) and not in dispute; otherwise ''. */
function sourcedFundsWhat(study, conflicts = []) {
  if (!study || study.checkStatus === 'failed' || study.siteStatus === 'not-official' || study.siteStatus === 'parked') return '';
  if (!study.checkedAt || !(study.basisUrl || (study.sources || []).length || study.officialSite)) return '';
  if ((conflicts || []).length) return '';
  const value = clean(study.fundsWhat);
  if (!value || /غير\s+معلن|غير\s+واضح|يحتاج\s+تحقق|غير\s+محسوم/.test(value)) return '';
  return value;
}
function caseLetter({ c, funder, documents = [], today, requested = null, gap = 0, attachments = null }) {
  const q = c.qalbi || {};
  const to = clean(funder.study?.officialName) || funder.name;
  const label = q.categoryLabel || q.groupLabel || 'مرضى القلب';
  const remaining = num(q.remaining);
  const ask = num(requested) !== null ? num(requested) : remaining;
  const lines = [
    `السادة/ ${to} المحترمين`,
    'السلام عليكم ورحمة الله وبركاته،',
    '',
    `الموضوع: طلب دعم علاج حالة ${label} (رقم ${q.code})`,
    '',
    ask !== null
      ? `نتقدم إليكم بطلب دعم بمبلغ ${sar(ask)} لاستكمال علاج حالة ${label}${q.urgent ? ' مصنفة لدى الجمعية «عاجلة»' : ''}.`
      : `نتقدم إليكم بطلب دعم لاستكمال علاج حالة ${label}${q.urgent ? ' مصنفة لدى الجمعية «عاجلة»' : ''}. [يُستكمل: المبلغ المطلوب]`,
  ];
  const money = [];
  if (num(q.goal) !== null) money.push(`تكلفة العلاج ${sar(q.goal)}`);
  if (num(q.raised) !== null) money.push(`جُمع منها ${sar(q.raised)}`);
  if (remaining !== null) money.push(`والمتبقي المطلوب للحالة: ${sar(remaining)}`);
  if (money.length) lines.push(`${money.join('، ')} (منصة قلبي، ${today}).${num(gap) ? ` ونغطي الفرق ${sar(gap)} من مصادر أخرى.` : ''}`);
  if (q.deadline) lines.push(`الموعد المستهدف لإتمام التمويل: ${q.deadline}.`);
  // A fact about the funder is written only when it rests on a usable official page with a date; a failed check, a
  // page that is not the funder's own, an unstated value or a field in conflict with the directory is left out.
  const fact = sourcedFundsWhat(funder.study, funder.conflicts);
  if (fact) lines.push('', `ونتقدم إليكم لأن مؤسستكم تعلن في موقعها الرسمي دعم: ${fact}`);
  lines.push('', 'الجمعية مسجلة في المركز الوطني لتنمية القطاع غير الربحي برقم (1119). بيانات المريض محفوظة لدى الجمعية، وتُقدَّم لكم عند الطلب بعد موافقته.');
  const files = Array.isArray(attachments) ? attachments : documents.filter(d => d.status === 'جاهز' && (!isDay(d.expiresAt) || d.expiresAt >= today)).map(d => d.displayName || d.category);
  if (files.length) lines.push('', 'المرفقات:', ...files.slice(0, 10).map(n => `• ${n}`));
  if (q.url) lines.push('', `صفحة الحالة على منصة قلبي: ${q.url}`);
  lines.push('', 'شاكرين لكم دعمكم،', '', '[الاسم والصفة]', 'جمعية رعاية مرضى القلب (قلبي) · info@qalbi.sa · +966550735885', `التاريخ: ${today}`);
  return lines.join('\n');
}

/** Documents expired or ending within 30 days (the latest of each category). */
// Renewals take weeks (a permit, a licence, a certificate): warn two months ahead, not one.
const RENEW_DAYS = 60;
function documentAlerts({ documents = [], kitKinds = [], permits = [], today }) {
  const latest = new Map();
  for (const d of documents) {
    if (!isDay(d.expiresAt) || d.status === 'غير متوفر') continue;
    const prev = latest.get(d.category);
    if (!prev || d.expiresAt > prev.expiresAt) latest.set(d.category, d);
  }
  const askedBy = new Map(kitKinds.filter(k => k.category).map(k => [k.category, k.count]));
  // The donation permits come from the national centre's public page (the monitor), not from an uploaded file.
  const fromPermits = permits.filter(p => isDay(p.permitExpiryDate)).map(p => ({ id: `permit-${p.id}`, name: clean(String(p.name || '').split('·').pop()) || 'تصريح التبرع الإلكتروني', category: 'permit', permit: true, expiresAt: p.permitExpiryDate, daysLeft: days(today, p.permitExpiryDate), askedBy: 0, href: p.url || '' }));
  return [...[...latest.values()].map(d => ({ id: d.id, name: d.displayName || d.category, category: d.category, expiresAt: d.expiresAt, daysLeft: days(today, d.expiresAt), askedBy: askedBy.get(d.category) || 0 })), ...fromPermits]
    .filter(a => a.daysLeft <= RENEW_DAYS).sort((a, b) => a.daysLeft - b.daysLeft);
}

/**
 * Months a funder's own wording names for a yearly window («يوليو وأغسطس من كل عام»، «سنوي: يفتح 1 سبتمبر…»).
 * Only Gregorian month names, and only with a yearly marker; anything else is left as text.
 */
const MONTH_WORDS = [['يناير'], ['فبراير'], ['مارس'], ['أبريل', 'ابريل', 'إبريل'], ['مايو'], ['يونيو', 'يونيه'], ['يوليو', 'يوليه'], ['أغسطس', 'اغسطس'], ['سبتمبر'], ['أكتوبر', 'اكتوبر'], ['نوفمبر'], ['ديسمبر']];
function seasonMonths(textValue) {
  const t = clean(textValue);
  if (!/كل عام|كل سنة|سنوي|سنويا|سنويًا|من كل/.test(t)) return [];
  // A text that names a year (2026, 1448) describes one dated round, not a rule for every year.
  if (/(?:19|20|14)\d{2}/.test(t.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)))) return [];
  return MONTH_WORDS.map((words, i) => (words.some(w => t.includes(w)) ? i + 1 : 0)).filter(Boolean);
}
/** The next first-of-month on or after today for one of these months. */
function nextMonthStart(months, today) {
  const y = Number(today.slice(0, 4)), opts = [];
  for (const m of months) for (const year of [y, y + 1]) { const d = `${year}-${String(m).padStart(2, '0')}-01`; if (d.slice(0, 7) >= today.slice(0, 7)) opts.push(d); }
  return opts.sort()[0] || '';
}

/**
 * Whether an opportunity's window is open by its source, or by what the team recorded over it. No approval is waited for.
 * A stated deadline still ahead means open; an announced opening date still ahead means not yet.
 */
function isOpenWindow(o, r = {}, today) {
  const deadline = r.teamDeadline || o.deadline || '', team = r.windowStatus && r.windowStatus !== 'يحتاج تحقق' ? r.windowStatus : '';
  if (isDay(deadline) && deadline < today) return false;
  const status = team || o.windowStatus || 'يحتاج تحقق';
  if (status !== 'يحتاج تحقق') return status === 'مفتوح';
  return isDay(deadline) && !(isDay(o.openingDate) && o.openingDate > today);
}
/** In Qalbi's field and able to include Riyadh. What the team has taken up is its own decision. */
const suitsQalbi = (o, r = {}) => ['تم التحقق', 'قيد التجهيز'].includes(r.status) || Boolean(clean(r.windowVerifiedBy) && r.windowStatus === 'مفتوح') || ((o.fitPriority ?? 1) <= 2 && !o.regionFit?.out);

/** One alert per opportunity and announced deadline; a deadline the team edits does not make it new. */
const openAlertKey = o => `open|${o.id}|${o.deadline || ''}`;

/** Monitored opportunities worth telling the team about: open, suitable, and nothing decided or sent yet. */
function openToAlert({ monitored = [], db = {}, today }) {
  return monitored.map(o => ({ o, r: db.opportunityApplications?.[o.id] || {} }))
    .filter(({ o, r }) => !String(o.confidence || '').includes('دليل خدمات') && !o.summary && isOpenWindow(o, r, today) && suitsQalbi(o, r)
      && !clean(r.windowVerifiedBy) && ![...SUBMITTED, 'لا يناسبنا'].includes(r.status))
    .map(({ o, r }) => { const deadline = r.teamDeadline || o.deadline || ''; return { id: o.id, key: openAlertKey(o), title: o.title, funder: o.sourceName, deadline, daysLeft: isDay(deadline) ? days(today, deadline) : null, hijri: Boolean(!r.teamDeadline && o.deadlineHijri), checkRegion: Boolean(o.regionFit?.hint) }; })
    .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
}
/**
 * Suitable calls to hear about before they open, or whose page gives no closing date: told once, when they appear.
 * A dated one is told again on the day it opens (openToAlert).
 */
function announcedToAlert({ monitored = [], db = {}, today }) {
  return monitored.map(o => ({ o, r: db.opportunityApplications?.[o.id] || {} })).filter(({ o, r }) => {
    if (String(o.confidence || '').includes('دليل خدمات') || o.summary || clean(r.windowVerifiedBy) || [...SUBMITTED, 'لا يناسبنا'].includes(r.status) || !suitsQalbi(o, r)) return false;
    const deadline = r.teamDeadline || o.deadline || '', closed = [r.windowStatus, o.windowStatus].includes('مغلق') || (isDay(deadline) && deadline < today);
    if (closed || isOpenWindow(o, r, today)) return false;
    if (isDay(o.openingDate) && o.openingDate > today) return true;
    // Without a date: only what has just been found. An old page that never gave one is not news.
    return !isDay(deadline) && (o.windowStatus || 'يحتاج تحقق') === 'يحتاج تحقق' && Boolean(o.firstSeen) && days(String(o.firstSeen).slice(0, 10), today) <= 3;
  }).map(({ o, r }) => ({ id: o.id, key: `new|${o.id}`, title: o.title, funder: o.sourceName, opens: isDay(o.openingDate) && o.openingDate > today ? days(today, o.openingDate) : null, checkRegion: Boolean(o.regionFit?.hint) }))
    .sort((a, b) => (a.opens ?? 999) - (b.opens ?? 999));
}
function announcedMessage(list) {
  const many = list.length > 1;
  return {
    title: many ? `فرص جديدة أُعلنت (${list.length})` : 'فرصة جديدة أُعلنت',
    body: `${list.slice(0, 3).map(x => `${clean(x.funder || x.title).slice(0, 50)} ${x.opens === null ? 'دون موعد إغلاق معلن' : `تفتح ${inDays(x.opens)}`}${x.checkRegion ? ' (تحقق من المنطقة)' : ''}`).join(' · ')}${list.length > 3 ? ` · و${list.length - 3} أخرى` : ''}. بحسب الإعلان؛ راجع المصدر.`,
    url: many ? '/opportunities.html' : `/opportunities.html#auto-${encodeURIComponent(list[0].id)}`,
  };
}
/** Days before closing on which an open opportunity is called to mind, and how each is said. */
const CLOSING_REMINDERS = { 7: 'بعد ٧ أيام', 3: 'بعد ٣ أيام', 1: 'غدًا', 0: 'اليوم' };
/** One message for all the newly open ones, nearest deadline first. */
function openMessage(list) {
  const one = list[0], many = list.length > 1;
  return {
    title: !many ? 'فرصة مفتوحة تناسب قلبي' : list.length === 2 ? 'فرصتان مفتوحتان تناسبان قلبي' : `${list.length} ${list.length <= 10 ? 'فرص' : 'فرصة'} مفتوحة تناسب قلبي`,
    body: `${list.slice(0, 3).map(x => `${clean(x.funder || x.title).slice(0, 50)}${x.daysLeft === null ? '' : ` تغلق ${inDays(x.daysLeft)}${x.hijri ? ' (محوّل من الهجري)' : ''}`}${x.checkRegion ? ' (تحقق من المنطقة)' : ''}`).join(' · ')}${list.length > 3 ? ` · و${list.length - 3} أخرى` : ''}. بحسب الإعلان؛ راجع الشروط ورابط التقديم.`,
    url: many ? '/opportunities.html' : `/opportunities.html#auto-${encodeURIComponent(one.id)}`,
  };
}

/** Dated events of the next 90 days, from what is recorded; and funders' announced cycles that have no date. */
function calendar({ donors = [], db = {}, monitored = [], funders = [], alerts = [], cases = [], today, horizon = 90, rounds }) {
  const end = addDays(today, horizon), events = [];
  const add = (date, kind, title, href, tone, extra) => { if (isDay(date) && date >= today && date <= end) events.push({ date, kind, title, href, tone, daysLeft: days(today, date), ...extra }); };
  for (const d of donors) {
    add(d['الموعد النهائي'], 'إغلاق التقديم', d['الجهة'], `/organization.html?id=${d.id}`, 'deadline');
    add(d['المتابعة القادمة'], 'متابعة جهة', d['الجهة'], `/organization.html?id=${d.id}`, 'follow');
  }
  for (const o of db.manualOpportunities || []) if (!['مغلقة', 'مرفوض', 'مقبول'].includes(o.status)) add(o.deadline, 'إغلاق التقديم', o.title, `/opportunities.html#manual-${o.id}`, 'deadline', { applied: SUBMITTED.includes(o.status), open: isOpenWindow(o, {}, today) });
  // A date the team set on a monitored opportunity wins over the one the monitor read (review item 10).
  for (const o of monitored) {
    const r = db.opportunityApplications?.[o.id];
    if (String(o.confidence || '').includes('دليل خدمات') || r?.status === 'لا يناسبنا') continue;
    add(r?.teamDeadline || o.deadline, 'إغلاق التقديم', o.title, `/opportunities.html#auto-${o.id}`, 'deadline', { applied: SUBMITTED.includes(r?.status), open: isOpenWindow(o, r, today), suits: suitsQalbi(o, r), fitPriority: o.fitPriority, checkRegion: o.regionFit?.hint || '', hijri: r?.teamDeadline ? '' : o.deadlineHijri || '', listed: isAnnouncer(o) && !o.confirmedByFunder ? siteName(o) : '' });
  }
  for (const t of db.tasks || []) if (t.status !== 'مكتملة') add(t.dueDate, 'مهمة', t.title, `/tasks.html#task-${encodeURIComponent(t.id)}`, 'task');
  for (const a of alerts) add(a.expiresAt, 'انتهاء وثيقة', a.name, '/requirements.html#document-kit', 'document');
  for (const c of cases) add(c.qalbi?.deadline, 'موعد حالة', c.qalbi?.categoryLabel ? `${c.qalbi.categoryLabel} · ${c.qalbi.code}` : c.qalbi?.code, '/needs.html#qalbi-cases', 'case');
  const cycles = funders.filter(f => f.study && clean(f.study.cycle) && !/غير معلن|غير مذكور/.test(f.study.cycle) && f.fit.level !== 'low')
    .map(f => { const months = seasonMonths(`${f.study.cycle} ${f.study.deadline || ''}`), opens = nextMonthStart(months, today); return { id: f.id, name: f.name, cycle: f.study.cycle, deadline: clean(f.study.deadline) && !/غير معلن/.test(f.study.deadline) ? f.study.deadline : '', fit: f.fit.level, verified: f.verification?.verified === true, href: `/organization.html?id=${f.id}`, months, opens, opensIn: opens ? days(today, opens) : null }; })
    .sort((a, b) => (b.verified - a.verified) || ({ high: 0, medium: 1, unknown: 2 }[a.fit] - { high: 0, medium: 1, unknown: 2 }[b.fit]));
  const expected = expectedWindows(funders, today, rounds), listed = new Set(expected.map(w => w.name));
  for (const w of expected) add(w.from, 'نافذة متوقعة، لم تُعلن', w.name, w.href, 'season');
  for (const c of cycles) if (c.opens && c.opens > today && !listed.has(c.name)) add(c.opens, 'تفتح دورتها عادةً', c.name, c.href, 'season');
  events.sort((a, b) => a.date.localeCompare(b.date));
  const seasons = MONTH_WORDS.map((w, i) => ({ month: i + 1, name: MONTHS[i], funders: cycles.filter(c => c.months.includes(i + 1)).map(c => ({ id: c.id, name: c.name, fit: c.fit, href: c.href })) }));
  return { events, cycles, seasons, expected, horizon };
}

/** One sentence for the month: applied, accepted, received, cases funded. Only what is recorded. */
function monthlyLine({ apps = [], gifts = [], needs = [], today }) {
  const month = today.slice(0, 7), name = MONTHS[Number(today.slice(5, 7)) - 1];
  const sent = apps.filter(a => SUBMITTED.includes(a.status) && a.date.startsWith(month));
  const accepted = apps.filter(a => a.status === 'مقبول' && (a.decisionDate || a.date).startsWith(month));
  // Money counts in the month it arrived (receivedOn); an older record without that date counts in its decision month.
  const fromGrants = apps.filter(a => a.status === 'مقبول' && (a.receivedOn || a.decisionDate || a.date).startsWith(month)).reduce((s, a) => s + (a.received || 0), 0);
  const monthGifts = gifts.filter(g => g.status === 'مستلم' && clean(g.receivedAt).startsWith(month));
  const fromGifts = monthGifts.reduce((s, g) => s + (Number(g.amount) || 0), 0);
  const caseIds = new Set(needs.filter(n => n.qalbi?.code).map(n => String(n.id)));
  const funded = new Set();
  for (const g of gifts) {
    if (g.status !== 'مستلم') continue;
    if (g.needId && caseIds.has(g.needId) && clean(g.receivedAt).startsWith(month)) funded.add(g.needId);
    for (const a of g.allocations || []) if (caseIds.has(a.needId) && clean(a.at).startsWith(month)) funded.add(a.needId);
  }
  const received = fromGrants + fromGifts;
  const parts = [];
  if (sent.length) parts.push(`قدّمنا على ${counted(sent.length, 'جهة', 'جهتين', 'جهات', 'جهة')}`);
  if (accepted.length) parts.push(accepted.length === 1 ? 'قُبل طلب واحد' : accepted.length === 2 ? 'قُبل طلبان' : `قُبل ${accepted.length} ${accepted.length <= 10 ? 'طلبات' : 'طلبًا'}`);
  if (received) parts.push(`واستلمنا ${sar(received)}${funded.size ? ` لعلاج ${counted(funded.size, 'حالة', 'حالتين', 'حالات', 'حالة')}` : ''}`);
  const text = parts.length ? `في ${name}: ${parts.join('، ')}.` : `لم يُسجَّل في ${name} تقديم أو قبول أو مبلغ مستلم بعد.`;
  return { month, name, text, sent: sent.length, accepted: accepted.length, received, casesFunded: funded.size, empty: !parts.length };
}

/**
 * Three to five steps, closest to money first:
 *   1 accepted but not fully received → 2 deadline within 10 days → 3 sent/in review and due a follow-up →
 *   4 in preparation → 5 open funder with high fit (missing documents named) → 6 a case still collecting →
 *   7 an expiring document that funders ask for.
 */
function todaySteps({ apps = [], funders = [], alerts = [], matches = [], events = [], expected = [], tasks = [], today, limit = 5 }) {
  const steps = [], used = new Set(), perTier = {}, CAP = { 2: 4, 5: 3, 6: 1, 7: 2, 8: 1 };
  const add = (s, funderKey) => {
    if (funderKey && used.has(funderKey)) return;
    if (CAP[s.tier] && (perTier[s.tier] || 0) >= CAP[s.tier]) return;
    if (funderKey) used.add(funderKey);
    perTier[s.tier] = (perTier[s.tier] || 0) + 1;
    steps.push(s);
  };
  const fkey = name => clean(name).replace(/\s+/g, ' ');

  for (const a of apps.filter(a => a.status === 'مقبول' && a.approved && (a.received || 0) < a.approved))
    add({ app: { key: a.key, kind: a.kind, id: a.id }, tier: 1, kind: 'money', tone: 'green', title: `${a.funder}: قُبل الطلب`, why: `اعتُمد ${sar(a.approved)} واستُلم ${sar(a.received || 0)}`, action: 'تابع استلام المبلغ', href: a.href, amount: a.approved - (a.received || 0) }, fkey(a.funder));

  // Only what suits Qalbi and can include Riyadh; the best fit first, then the nearest. The rest stays in the list and the calendar.
  const closing = events.filter(e => e.kind === 'إغلاق التقديم' && e.daysLeft <= 10 && !e.applied && e.open !== false && e.suits !== false)
    .sort((a, b) => Boolean(a.checkRegion) - Boolean(b.checkRegion) || (a.fitPriority ?? 1) - (b.fitPriority ?? 1) || a.daysLeft - b.daysLeft);
  for (const e of closing)
    add({ tier: 2, kind: 'deadline', tone: 'red', title: `${e.title}: يغلق التقديم ${inDays(e.daysLeft)}`, why: [`آخر موعد ${e.date}`, e.hijri && `محوّل من ${e.hijri}، وقد يختلف يومًا`, e.listed && `بحسب إعلان في ${e.listed}`, e.checkRegion && `دورتها السابقة كانت لمناطق أخرى (${e.checkRegion})`].filter(Boolean).join(' · '), action: e.checkRegion ? 'اسأل الجهة: هل تشمل الرياض؟' : 'افتح وقدّم', href: e.href, daysLeft: e.daysLeft }, fkey(e.title));

  // A task past its date (a permit to renew, a portal to register in) is today's work, not a «non-urgent» follow-up.
  for (const t of tasks.filter(t => t.status !== 'مكتملة' && isDay(t.dueDate) && t.dueDate <= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const late = days(t.dueDate, today);
    add({ tier: 2, kind: 'task', tone: 'red', title: t.title, why: late ? `${late === 1 ? 'متأخرة يومًا واحدًا' : late === 2 ? 'متأخرة يومين' : `متأخرة ${late} ${late <= 10 ? 'أيام' : 'يومًا'}`}${clean(t.owner) ? ` · المسؤول: ${t.owner}` : ' · بلا مسؤول'}` : 'مستحقة اليوم', action: 'افتح المهمة', href: `/tasks.html#task-${encodeURIComponent(t.id)}`, daysLeft: -late });
  }

  for (const a of apps.filter(a => ['تم التقديم', 'قيد المراجعة'].includes(a.status))) {
    const since = a.date ? days(a.date, today) : null;
    const due = a.nextFollowup ? a.nextFollowup <= today : since !== null && since >= 14;
    if (due) add({ app: { key: a.key, kind: a.kind, id: a.id }, tier: 3, kind: 'follow', tone: 'teal', title: `${a.funder}: ${a.status === 'قيد المراجعة' ? 'الطلب قيد المراجعة' : 'أُرسل الطلب'}`, why: since !== null ? `منذ ${since} يوم بلا قرار` : 'موعد المتابعة حلّ', action: 'تابع مع الجهة', href: a.href }, fkey(a.funder));
  }

  for (const a of apps.filter(a => a.stage === 'preparing'))
    add({ app: { key: a.key, kind: a.kind, id: a.id }, tier: 4, kind: 'prepare', tone: 'amber', title: `${a.funder}: الطلب قيد التجهيز`, why: a.owner ? `المسؤول: ${a.owner}` : 'لم يُحدد مسؤول', action: 'أكمل الطلب وأرسله', href: a.href }, fkey(a.funder));

  const busy = new Set(apps.map(a => fkey(a.funder)));
  for (const w of expected.filter(w => w.opensIn <= 14 && !busy.has(fkey(w.name))).slice(0, 2)) // the calendar has them all
    add({ tier: 4, kind: 'expected', tone: 'amber', title: w.opensIn > 0 ? `${w.name}: نافذة متوقعة ${inDays(w.opensIn)}` : `${w.name}: يُتوقع أن بابها مفتوح الآن`, why: `متوقعة ولم تُعلن. ${w.basis}`, action: 'تحقق من موقعها الرسمي وجهّز الطلب', href: w.href }, fkey(w.name));
  for (const f of funders.filter(f => f.standing?.key === 'apply' && f.fit.level === 'high' && !f.fit.conflict && !busy.has(fkey(f.name))).sort((a, b) => b.fit.score - a.fit.score)) {
    const missing = f.missingLabels || [];
    add({ tier: 5, kind: 'apply', tone: 'teal', title: `${f.name}: بابها مفتوح`, why: missing.length ? `ينقصك ${missing.slice(0, 2).join(' و')}${missing.length > 2 ? ` و${missing.length - 2} أخرى` : ''}` : f.kitKnown ? 'وثائقك المطلوبة جاهزة' : f.fit.reasons.join(' · '), action: missing.length ? `جهّز ${missing[0]}` : 'قدّم الآن', href: missing.length ? '/requirements.html#document-kit' : `/organization.html?id=${f.id}`, fit: f.fit.label }, fkey(f.name));
  }

  for (const m of matches.filter(m => m.funders.length && (m.remaining || 0) > 0).sort((a, b) => Number(b.urgent) - Number(a.urgent) || (b.remaining || 0) - (a.remaining || 0)))
    add({ tier: 6, kind: 'case', tone: 'rose', title: `حالة ${m.label}${m.urgent ? ' (عاجلة)' : ''}: باقٍ ${sar(m.remaining)}`, why: `جهة مقترحة: ${m.funders[0].name}`, action: 'اطلب لها دعمًا', href: `/needs.html?case=${encodeURIComponent(m.caseId)}#qalbi-cases` });

  for (const d of alerts)
    add({ tier: 7, kind: 'document', tone: d.daysLeft < 0 ? 'red' : 'amber', title: d.daysLeft < 0 ? `${d.name}: ${d.permit ? 'انتهى' : 'انتهت'}` : `${d.name}: ${d.permit ? 'ينتهي' : 'تنتهي'} ${inDays(d.daysLeft)}`, why: [d.daysLeft < 0 ? `${d.permit ? 'انتهى' : 'انتهت'} في ${d.expiresAt}` : `آخر يوم ${d.expiresAt}`, d.askedBy ? `تطلبها ${d.askedBy} جهة` : d.permit ? 'تشترطه جهات عند التقديم' : ''].filter(Boolean).join(' · '), action: d.permit ? 'ابدأ التجديد' : 'جدّدها وارفع النسخة', href: d.permit ? '/tasks.html' : '/requirements.html#document-kit' });

  // A site that keeps refusing the monitor is never checked again by itself: a suitable funder there needs a person.
  for (const f of funders.filter(f => f.monitor?.status === 'monitored' && (f.monitor.failures || 0) >= MONITOR_STUCK && ['high', 'medium'].includes(f.fit?.level)).sort((a, b) => b.fit.score - a.fit.score))
    add({ tier: 8, kind: 'monitor', tone: 'amber', title: `${f.name}: الرصد الآلي متوقف`, why: 'تعذّر فحص موقعها آليًا', action: 'افتح موقعها وتحقق يدويًا', href: `/organization.html?id=${f.id}` }, fkey(f.name));

  return steps.sort((a, b) => a.tier - b.tier).slice(0, limit);
}

/**
 * Review item 44: «يحتاج تدخلك». One short list of what only a person can fix, shown on Today only when non-empty:
 * failing sources, page changes waiting for review, an old Qalbi pull, and deadlines within 7 days with no owner.
 */
const plural = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
function attention({ sources = [], changes = [], qalbi = null, prepared = [], today, now = Date.now() }) {
  const items = [];
  const failing = sources.filter(s => !s.manualOnly && (s.consecutiveFailures || 0) >= 2).sort((a, b) => (b.priority - a.priority) || (b.consecutiveFailures - a.consecutiveFailures));
  if (failing.length) items.push({ kind: 'sources', tone: failing.some(s => s.priority) ? 'red' : 'amber', count: failing.length,
    title: `${plural(failing.length, 'مصدر رصد متوقف', 'مصدرا رصد متوقفان', 'مصادر رصد متوقفة', 'مصدر رصد متوقفًا')}`,
    why: failing.slice(0, 3).map(s => s.name).join('، '), action: 'افتحها يدويًا', href: '/sources.html' });
  const pending = changes.filter(c => c.status === 'تحتاج تحقق');
  if (pending.length) items.push({ kind: 'changes', tone: pending.some(c => c.priority) ? 'red' : 'amber', count: pending.length,
    title: `${plural(pending.length, 'تغيير واحد', 'تغييران', 'تغييرات', 'تغييرًا')} في صفحات الجهات بانتظار المراجعة`,
    why: `أقدمها رُصد ${pending.map(c => clean(c.detectedAt).slice(0, 10)).filter(Boolean).sort()[0] || 'غير معلن'}`, action: 'راجعها', href: '/review.html' });
  if (qalbi?.on) {
    const ok = Date.parse(qalbi.lastPullOkAt || ''), hours = Number.isFinite(ok) ? Math.floor((now - ok) / 3600000) : null;
    if (hours === null || hours >= 1) items.push({ kind: 'qalbi', tone: hours === null || hours >= 6 ? 'red' : 'amber', count: hours,
      title: hours === null ? 'لم ينجح أي سحب من قلبي بعد' : `آخر سحب ناجح من قلبي قبل ${(hours === 1 ? 'ساعة' : plural(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'))}`,
      why: qalbi.lastError ? clean(qalbi.lastError).slice(0, 120) : 'أرقام الحالات وسقف التمويل قد تكون قديمة', action: 'حدّث بيانات قلبي', href: '/needs.html#qalbi-cases' });
  }
  const soon = prepared.filter(p => isDay(p.deadline) && p.deadline >= today && days(today, p.deadline) <= 7 && !clean(p.owner)).sort((a, b) => a.deadline.localeCompare(b.deadline));
  if (soon.length) items.push({ kind: 'owner', tone: 'amber', count: soon.length,
    title: `${plural(soon.length, 'طلب واحد', 'طلبان', 'طلبات', 'طلبًا')} موعده خلال أسبوع بلا مسؤول`,
    why: soon.slice(0, 3).map(p => `${p.title} (${p.deadline})`).join('، '), action: 'سمِّ مسؤولًا', href: '/applications.html' });
  return items;
}

const monthEnd = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

/** The month for the board: what the radar recorded (applications, decisions, money) beside Qalbi's own totals. */
function boardReport({ apps = [], gifts = [], needs = [], funders = [], month, qalbi = null, today, openOpportunities = null }) {
  const end = month === today.slice(0, 7) ? today : monthEnd(month);
  const line = monthlyLine({ apps, gifts, needs, today: end });
  const inMonth = d => clean(d).startsWith(month);
  const sent = apps.filter(a => SUBMITTED.includes(a.status) && inMonth(a.date)).map(a => ({ funder: a.funder, title: a.title, date: a.date, requested: a.requested }));
  const accepted = apps.filter(a => a.status === 'مقبول' && inMonth(a.decisionDate || a.date)).map(a => ({ funder: a.funder, approved: a.approved, received: a.received }));
  const rejected = apps.filter(a => a.status === 'مرفوض' && inMonth(a.decisionDate || a.date)).map(a => ({ funder: a.funder, reason: a.reason }));
  const open = apps.filter(a => ['sent', 'review'].includes(a.stage)).length;
  const pipe = pipeline(apps).totals;
  const fit = funders.reduce((acc, f) => ({ ...acc, [f.fit?.level || 'unknown']: (acc[f.fit?.level || 'unknown'] || 0) + 1 }), {});
  // The cover: three numbers a board member reads first. As of the report date, from recorded data only.
  // For a past month the cover is as of that month's last day: money received by then, and applications sent by then
  // that had no decision yet. The current month reads today's records as they are.
  const current = end === today;
  const by = d => Boolean(d) && d <= end;
  const receivedBy = apps.filter(a => (a.received || 0) > 0 && (current || by(a.receivedOn || a.decisionDate || a.date)));
  const waiting = current ? apps.filter(a => ['sent', 'review'].includes(a.stage))
    : apps.filter(a => ['sent', 'review', 'accepted', 'rejected'].includes(a.stage) && by(a.date) && !by(a.decisionDate || (['accepted', 'rejected'].includes(a.stage) ? a.date : '')));
  const cover = {
    asOf: end,
    received: { amount: receivedBy.reduce((sum, a) => sum + (a.received || 0), 0), count: receivedBy.length },
    pipeline: { amount: waiting.reduce((sum, a) => sum + (a.requested || 0), 0), count: waiting.length, unpriced: waiting.filter(a => !a.requested).length, preparing: current ? apps.filter(a => a.stage === 'preparing').length : null },
    opportunities: openOpportunities || { total: 0, funders: 0, monitored: 0, manual: 0 },
  };
  return { month, name: line.name, line, cover, sent, accepted, rejected, openApplications: open, totals: pipe, funders: { total: funders.length, high: fit.high || 0, medium: fit.medium || 0, apply: funders.filter(f => f.standing?.key === 'apply' && f.verification?.verified === true).length, unverifiedApply: funders.filter(f => f.standing?.key === 'apply' && f.verification?.verified !== true).length }, qalbi };
}

/** The phone notification for a document that ends soon, with the counted noun in the form its number asks for. */
function documentReminder({ name, daysLeft, askedBy, permit }) {
  const counted = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : `${n} ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`);
  return {
    title: daysLeft === 0 ? `تنتهي اليوم: ${name}` : `تنتهي بعد ${counted(daysLeft, 'يوم', 'يومين', 'أيام', 'يومًا')}: ${name}`,
    body: permit ? 'ابدأ تجديده من بوابة المركز الوطني الآن؛ جهات الدعم تشترط تصريحًا ساريًا.' : `${askedBy ? `تطلبها ${counted(askedBy, 'جهة واحدة', 'جهتان', 'جهات', 'جهة')} عند التقديم. ` : ''}جدّدها وارفع النسخة الجديدة حتى لا يتعطل أي طلب.`,
    url: permit ? '/tasks.html' : '/requirements.html#document-kit',
  };
}

module.exports = { isOpenWindow, suitsQalbi, openAlertKey, openToAlert, openMessage, announcedToAlert, announcedMessage, CLOSING_REMINDERS, RENEW_DAYS, shortlist, documentReminder, attention, sourcedFundsWhat, boardReport, seasonMonths, nextMonthStart, fitOf, reviewQueue, REVIEW_LEVELS, collectApplications, pipeline, caseMatches, caseLetter, documentAlerts, calendar, monthlyLine, todaySteps, STAGES, SUBMITTED };
