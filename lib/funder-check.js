'use strict';
/**
 * «تحقق الجهات»: what the official-site check says about each funder against the three conditions for high fit,
 * and where the directory and the official site disagree.
 *
 * High fit needs all three, from the official site:
 *   1. funds patient treatment or health charities (treatment or health = yes)
 *   2. accepts a Riyadh-based charity serving the whole kingdom (riyadhOk = yes)
 *   3. applying is open now, or seasonal, through a known channel
 * A disagreement between the directory and the official site is an alert: the funder stays out of every
 * recommendation until the team settles it.
 */
const clean = value => String(value ?? '').trim();

const HEALTH = /صح|طب|علاج|مرض|مستشف|دواء|أدوي|ادوي|رعاية صحية|إعاقة|اعاقة/;
const KNOWN_CHANNELS = ['portal', 'email', 'form', 'letter'];
const STATUS_LABEL = { open: 'مفتوح الآن', seasonal: 'موسمي', closed: 'مغلق', 'not-stated': 'غير معلن' };
const YES_NO_LABEL = { yes: 'نعم', no: 'لا', unclear: 'غير واضح' };
const RIYADH = /الرياض|المملكة|جميع المناطق|كل المناطق|كافة المناطق|جميع مناطق|وطني|السعودية/;

/** open | seasonal | closed | not-stated, from the new field or, for older studies, from open_now. */
function applicationStatus(study) {
  if (!study) return 'not-stated';
  if (['open', 'seasonal', 'closed', 'not-stated'].includes(study.applicationStatus)) return study.applicationStatus;
  if (study.channel === 'closed' || study.channel === 'invitation-only') return 'closed';
  return study.openNow === 'yes' ? 'open' : study.openNow === 'no' ? 'closed' : 'not-stated';
}
const knownChannel = study => Boolean(study && (KNOWN_CHANNELS.includes(study.channel) || study.applicationUrl));

/** The three conditions, each with its answer, and the ones not met (Arabic, short). */
function conditions(input) {
  // A check that failed, or a site that is not the funder's own, proves nothing.
  const study = input && input.checkStatus !== 'failed' && input.siteStatus !== 'not-official' ? input : null;
  const funds = study ? (study.treatment === 'yes' || study.health === 'yes' ? 'yes' : study.health === 'no' && study.treatment !== 'yes' ? 'no' : 'unclear') : 'unclear';
  const riyadh = study?.riyadhOk || 'unclear';
  const status = applicationStatus(study);
  const window = (status === 'open' || status === 'seasonal') && knownChannel(study);
  const unmet = [];
  if (funds !== 'yes') unmet.push(funds === 'no' ? 'لا تموّل العلاج أو الصحة' : 'تمويل العلاج أو الصحة غير واضح');
  if (riyadh !== 'yes') unmet.push(riyadh === 'no' ? 'دعمها مقيّد بمنطقة أخرى' : 'قبول جمعية مقرها الرياض غير واضح');
  if (!window) unmet.push(status === 'closed' ? 'التقديم مغلق' : status === 'not-stated' ? 'حالة التقديم غير معلنة' : 'قناة التقديم غير معروفة');
  return { funds, riyadh, status, window, met: unmet.length === 0, unmet };
}

/** Disagreements between the directory rows and the official-site study. Each is one Arabic sentence. */
function conflicts(records = [], study = null) {
  if (!study || study.checkStatus === 'failed' || study.siteStatus === 'not-official') return [];
  const out = [];
  const fields = records.map(record => clean(record.fields?.['مجالات الدعم'])).filter(Boolean);
  const studyHealth = study.treatment === 'yes' || study.health === 'yes';
  if (fields.length && studyHealth && !fields.some(f => HEALTH.test(f)))
    out.push(`الدليل يذكر أن مجالها «${fields[0].slice(0, 120)}»، والموقع الرسمي يذكر دعم الصحة أو العلاج`);
  if (fields.length && study.health === 'no' && fields.some(f => HEALTH.test(f)))
    out.push('الدليل يذكر مجالًا صحيًا، والموقع الرسمي لا يذكر الصحة بين ما يدعمه');
  const scope = records.map(record => clean(record.fields?.['قيد النطاق الجغرافي'])).find(Boolean) || '';
  if (scope && study.riyadhOk === 'yes' && !RIYADH.test(scope) && !/لا يوجد|لا قيد|بدون/.test(scope))
    out.push(`الدليل يقيّد دعمها بـ«${scope.slice(0, 80)}»، والموقع الرسمي يذكر نطاقًا يشمل الرياض`);
  if (clean(study.directoryConflict)) out.push(clean(study.directoryConflict).slice(0, 300));
  return [...new Set(out)];
}

/**
 * Whether the automatic check is really running: at least one non-manual source succeeded in the last 72 hours.
 * Until then the «الفرص المرصودة» page and every «بابها مفتوح» sign stay hidden.
 */
function monitorHealth(status = {}, now = Date.now()) {
  const sources = (status.sources || []).filter(source => !source.manualOnly);
  const recent = sources.filter(source => source.lastSuccessAt && now - Date.parse(source.lastSuccessAt) <= 72 * 3600 * 1000);
  const directoryChecked = Number(status.directory?.checked || status.directoryHealth?.checked || 0);
  return { working: recent.length > 0, succeeded: recent.length, total: sources.length, directoryChecked };
}

/** One row of the verification report. */
function reportRow({ id, name, records = [], study = null, fit = null }) {
  const c = conditions(study);
  return {
    id, name, no: records.map(record => clean(record.serial ?? record.fields?.['م'])).filter(Boolean).join('، '),
    checked: Boolean(study), checkStatus: !study ? 'not-checked' : study.checkStatus === 'failed' || (!study.checkStatus && study.siteStatus !== 'ok') ? 'failed' : 'ok',
    failure: clean(study?.checkFailureReason) || (study && study.siteStatus && study.siteStatus !== 'ok' ? study.siteStatus : ''),
    funds: c.funds, riyadh: c.riyadh, status: c.status, applicationUrl: study?.applicationUrl || '',
    basisUrl: study?.basisUrl || study?.sources?.[0] || study?.officialSite || '', checkedAt: study?.checkedAt || '',
    highReady: c.met, unmet: c.unmet, conflicts: conflicts(records, study), fit: fit?.level || 'unknown',
  };
}
function reportSummary(rows) {
  const n = fn => rows.filter(fn).length;
  return {
    total: rows.length, checkedOk: n(r => r.checkStatus === 'ok'), failed: n(r => r.checkStatus === 'failed'), notChecked: n(r => r.checkStatus === 'not-checked'),
    fundsYes: n(r => r.funds === 'yes'), riyadhNo: n(r => r.riyadh === 'no'), open: n(r => r.status === 'open'), seasonal: n(r => r.status === 'seasonal'),
    highReady: n(r => r.highReady), conflicts: n(r => r.conflicts.length),
  };
}
const CSV_HEAD = ['م', 'الجهة', 'نتيجة الفحص', 'سبب الفشل', 'تموّل العلاج أو الصحة', 'تقبل جمعية في الرياض', 'حالة التقديم', 'رابط التقديم', 'رابط الحكم', 'تاريخ الفحص', 'تحقق شروط الملاءمة العالية', 'الشروط الناقصة', 'تعارض مع الدليل'];
function reportCsv(rows) {
  const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map(r => [r.no, r.name, { ok: 'نجح', failed: 'فشل', 'not-checked': 'لم يُفحص' }[r.checkStatus], r.failure, YES_NO_LABEL[r.funds], YES_NO_LABEL[r.riyadh], STATUS_LABEL[r.status], r.applicationUrl, r.basisUrl, r.checkedAt, r.highReady ? 'نعم' : 'لا', r.unmet.join('؛ '), r.conflicts.join('؛ ')].map(cell).join(','));
  return `﻿${[CSV_HEAD.map(cell).join(','), ...lines].join('\r\n')}\r\n`;
}

module.exports = { applicationStatus, conditions, conflicts, monitorHealth, reportRow, reportSummary, reportCsv, STATUS_LABEL, YES_NO_LABEL };
