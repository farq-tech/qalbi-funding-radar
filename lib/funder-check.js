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

// «نطاق الدعم الجغرافي». The official site wins; the directory note is used only when the site says nothing.
const PLACES = /عسير|الشرقية|الغربية|الجنوبية|الشمالية|مكة|المدينة المنورة|منطقة المدينة|عنيزة|البكيرية|المذنب|الجبيل|ينبع|حائل|الباحة|الحدود الشمالية|القصيم|جازان|نجران|تبوك|الجوف|الأحساء|الاحساء|شقراء|الدمام|الخبر|الطائف|جدة|أبها|ابها/;
const RESTRICTS = /فقط|خاص|مختص|متخصص|داخل|مختصر|نطاق|ثلاث مدن|تعمل في/;
const NATIONAL = /جهة وطنية|منصة وطنية|منصة إلكترونية وطنية|تمويل جماعي وطنية|جميع المناطق|كل المناطق|كافة المناطق/;
const SCOPE_LABEL = { national: 'وطني (يشمل الرياض)', region: 'مقيّد بمنطقة أو مدينة أخرى', 'not-stated': 'غير معلن' };
function geoScope(records = [], input = null) {
  const study = input && input.checkStatus !== 'failed' && input.siteStatus !== 'not-official' ? input : null;
  const sourceUrl = study ? study.basisUrl || study.sources?.[0] || study.officialSite || '' : '';
  if (study?.riyadhOk === 'no') return { kind: 'region', excludesRiyadh: true, basis: 'official', label: SCOPE_LABEL.region, text: clean(study.riyadhEvidence || study.geographicScope).slice(0, 300), sourceUrl, checkedAt: study.checkedAt || '' };
  if (study?.riyadhOk === 'yes') return { kind: 'national', excludesRiyadh: false, basis: 'official', label: SCOPE_LABEL.national, text: clean(study.riyadhEvidence || study.geographicScope).slice(0, 300), sourceUrl, checkedAt: study.checkedAt || '' };
  const note = records.map(record => clean(record.fields?.['قيد النطاق الجغرافي'])).find(Boolean) || '';
  if (note && NATIONAL.test(note)) return { kind: 'national', excludesRiyadh: false, basis: 'directory', label: SCOPE_LABEL.national, text: note.slice(0, 300), sourceUrl: '', checkedAt: '' };
  const named = /^الاسم يشير/.test(note);
  if (note && PLACES.test(note) && !/الرياض/.test(note) && (RESTRICTS.test(note) || named || /^منطقة\s/.test(note)))
    return { kind: 'region', excludesRiyadh: true, basis: named ? 'directory-name' : 'directory', label: named ? 'مقيّد حسب اسم الجهة (يحتاج تحقق)' : SCOPE_LABEL.region, text: note.slice(0, 300), sourceUrl: '', checkedAt: '' };
  return { kind: 'not-stated', excludesRiyadh: false, basis: note ? 'directory' : '', label: SCOPE_LABEL['not-stated'], text: '', sourceUrl: '', checkedAt: '' };
}

/** The three conditions, each with its answer, and the ones not met (Arabic, short). */
function conditions(input, { scope = null } = {}) {
  // A check that failed, or a site that is not the funder's own, proves nothing.
  const study = input && input.checkStatus !== 'failed' && input.siteStatus !== 'not-official' ? input : null;
  const funds = study ? (study.treatment === 'yes' || study.health === 'yes' ? 'yes' : study.health === 'no' && study.treatment !== 'yes' ? 'no' : 'unclear') : 'unclear';
  const riyadh = scope?.excludesRiyadh ? 'no' : study?.riyadhOk || 'unclear';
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
 * Whether a named team member approved this funder: confirmed the official-site check («آخر تحقق» on or after the
 * check date, with a name), settled its fit with a name after the check, or recorded the window themselves.
 * Unverified funders are still shown without a warning label, but never counted, never «ملاءمة عالية», never alerted.
 * reasons: why it is not verified (not reviewed, failed check, conflicting sources), each { key, text }.
 */
function funderVerification({ study = null, confirmation = null, review = null, standing = null, conflicts: found = [] } = {}) {
  const checkedAt = clean(study?.checkedAt);
  const byReview = review && clean(review.by) && (!checkedAt || clean(review.at) >= checkedAt) ? { by: clean(review.by), at: clean(review.at), basis: 'قرار الملاءمة' } : null;
  const byConfirm = confirmation?.confirmed ? { by: '', at: '', basis: confirmation.text } : null;
  const byTeamWindow = /^تحقق الفريق/.test(clean(standing?.source)) ? { by: clean(standing.source).replace(/^تحقق الفريق \(|\)$/g, ''), at: clean(standing.checkedAt), basis: 'نافذة سجّلها الفريق' } : null;
  const approved = byConfirm || byReview || byTeamWindow;
  const reasons = [];
  if (!study) reasons.push({ key: 'not-checked', text: 'لم يُفحص موقعها الرسمي بعد' });
  else if (study.checkStatus === 'failed' || ['unreachable', 'parked', 'not-official', 'redirected-to-other'].includes(study.siteStatus))
    reasons.push({ key: 'check-failed', text: `فشل فحص الموقع الرسمي${clean(study.checkFailureReason) ? `: ${clean(study.checkFailureReason).slice(0, 200)}` : ''}` });
  if (found.length) reasons.push({ key: 'conflict', text: `تعارض في المصادر: ${found.slice(0, 2).join('؛ ').slice(0, 300)}` });
  if (!approved) reasons.push({ key: 'not-reviewed', text: 'لم يعتمدها مراجع من الفريق بعد' });
  return { verified: Boolean(approved), by: approved?.by || '', at: approved?.at || '', basis: approved?.basis || '', reasons: approved ? reasons.filter(r => r.key === 'conflict') : reasons };
}
/** «بابها مفتوح» counts a funder only when its door is open and a team member approved it. */
const countsAsOpen = f => f?.standing?.key === 'apply' && f?.verification?.verified === true;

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
  const scope = geoScope(records, study);
  const c = conditions(study, { scope });
  return {
    id, name, no: records.map(record => clean(record.serial ?? record.fields?.['م'])).filter(Boolean).join('، '),
    checked: Boolean(study), checkStatus: !study ? 'not-checked' : study.checkStatus === 'failed' || (!study.checkStatus && study.siteStatus !== 'ok') ? 'failed' : 'ok',
    failure: clean(study?.checkFailureReason) || (study && study.siteStatus && study.siteStatus !== 'ok' ? study.siteStatus : ''),
    funds: c.funds, riyadh: c.riyadh, status: c.status, applicationUrl: study?.applicationUrl || '',
    basisUrl: study?.basisUrl || study?.sources?.[0] || study?.officialSite || '', checkedAt: study?.checkedAt || '',
    highReady: c.met, unmet: c.unmet, conflicts: conflicts(records, study), fit: fit?.level || 'unknown',
    scope: { label: scope.label, text: scope.text, basis: scope.basis, excludesRiyadh: scope.excludesRiyadh },
  };
}
function reportSummary(rows) {
  const n = fn => rows.filter(fn).length;
  return {
    total: rows.length, checkedOk: n(r => r.checkStatus === 'ok'), failed: n(r => r.checkStatus === 'failed'), notChecked: n(r => r.checkStatus === 'not-checked'),
    fundsYes: n(r => r.funds === 'yes'), riyadhNo: n(r => r.riyadh === 'no'), open: n(r => r.status === 'open'), seasonal: n(r => r.status === 'seasonal'),
    highReady: n(r => r.highReady), conflicts: n(r => r.conflicts.length), restricted: n(r => r.scope?.excludesRiyadh),
  };
}
const CSV_HEAD = ['م', 'الجهة', 'نتيجة الفحص', 'سبب الفشل', 'تموّل العلاج أو الصحة', 'تقبل جمعية في الرياض', 'نطاق الدعم الجغرافي', 'حالة التقديم', 'رابط التقديم', 'رابط الحكم', 'تاريخ الفحص', 'تحقق شروط الملاءمة العالية', 'الشروط الناقصة', 'تعارض مع الدليل'];
function reportCsv(rows) {
  const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map(r => [r.no, r.name, { ok: 'نجح', failed: 'فشل', 'not-checked': 'لم يُفحص' }[r.checkStatus], r.failure, YES_NO_LABEL[r.funds], YES_NO_LABEL[r.riyadh], [r.scope?.label, r.scope?.text].filter(Boolean).join(': '), STATUS_LABEL[r.status], r.applicationUrl, r.basisUrl, r.checkedAt, r.highReady ? 'نعم' : 'لا', r.unmet.join('؛ '), r.conflicts.join('؛ ')].map(cell).join(','));
  return `﻿${[CSV_HEAD.map(cell).join(','), ...lines].join('\r\n')}\r\n`;
}

module.exports = { funderVerification, countsAsOpen, applicationStatus, geoScope, SCOPE_LABEL, conditions, conflicts, monitorHealth, reportRow, reportSummary, reportCsv, STATUS_LABEL, YES_NO_LABEL };
