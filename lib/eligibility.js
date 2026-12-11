'use strict';
// «هل نحن جاهزون؟»: one line on every opportunity, worked out from what is recorded, never guessed.
//   جاهزون للتقديم الآن                            every condition is met and the window is open
//   ينقصنا: القوائم المالية المدققة لسنة 2025، …   each missing item, with where to fix it
// Conditions come from three places: what most funders ask for (the funder review of December 2026: a valid
// licence, the last year's audited statements, a bank account in the association's name), what the funder's own
// record asks for, and what the announcement's requirements text names. A fact nobody recorded is «غير موثّق»: it is
// listed as missing, because the team cannot rely on it when submitting.

const { evaluateEligibility, ELIGIBILITY_LABELS } = require('./funders');
const { matchRequirements } = require('./readiness');
const { normalizeName, riyadhDate } = require('./core');

const CORE = ['licence', 'audited', 'bank'];
// Requirement wording that maps to a recorded fact (code) rather than to a document.
const TEXT_CODES = [
  ['licence', ['ترخيص', 'شهاده تسجيل', 'شهاده التسجيل']],
  ['audited', ['قوائم ماليه', 'القوائم الماليه', 'مدققه', 'مراجع خارجي']],
  ['bank', ['حساب بنكي', 'الحساب البنكي', 'ايبان', 'iban']],
  ['donation-permit', ['تصريح', 'جمع التبرعات']],
  ['governance-80', ['حوكمه']],
  ['vat', ['ضريبه القيمه']],
  ['ncnp-updated', ['المركز الوطني', 'تحديث البيانات']],
].map(([code, words]) => [code, words.map(normalizeName)]);
// Documents whose requirement is covered by a code above are not asked twice.
const COVERED_GROUPS = new Set(['الترخيص أو شهادة التسجيل', 'القوائم المالية المعتمدة', 'بيانات الحساب البنكي', 'تصريح جمع التبرعات', 'الحوكمة والسياسات', 'شهادة الزكاة أو الضريبة']);

const FIX = { profile: '/needs.html#qalbi-profile', documents: '/requirements.html' };
const FILE_FOR = {
  licence: { ask: 'الترخيص', label: 'الترخيص أو شهادة التسجيل' },
  audited: { ask: 'القوائم المالية', label: 'القوائم المالية المدققة' },
  bank: { ask: 'خطاب الحساب البنكي', label: 'بيانات الحساب البنكي' },
};

function codesFromText(text) {
  const key = normalizeName(text);
  return TEXT_CODES.filter(([, words]) => words.some(w => key.includes(w))).map(([code]) => code);
}

/** The audited-statements line names the year funders expect: the last full year. */
function labelFor(code, today) {
  if (code === 'audited') return `القوائم المالية المدققة لسنة ${Number(today.slice(0, 4)) - 1}`;
  if (code === 'licence') return 'ترخيص ساري للجمعية';
  if (code === 'bank') return 'حساب بنكي باسم الجمعية';
  return ELIGIBILITY_LABELS[code] || code;
}

/**
 * @param {object} p
 * @param {object} p.opportunity { requirements, eligibility, windowStatus }
 * @param {string[]} [p.funderCodes] eligibility codes on the funder's record
 * @param {object} p.profile organization profile (withProfileDefaults)
 * @param {object[]} p.documents
 * @param {object} [p.context] { permitStatus, registrationStatus }
 */
function opportunityVerdict({ opportunity = {}, funderCodes = [], profile = {}, documents = [], context = {}, now = new Date() }) {
  const today = riyadhDate(now);
  const text = `${opportunity.requirements || ''}\n${opportunity.eligibility || ''}`;
  const codes = [...new Set([...CORE, ...funderCodes, ...codesFromText(text)])];
  const checks = evaluateEligibility(codes, profile, { ...context, today });
  const missing = [], ready = [];
  for (const c of checks) {
    const label = labelFor(c.code, today);
    // A recorded fact is not enough: funders ask for the file itself. The core three need a usable document too.
    if (c.status === 'جاهز' && FILE_FOR[c.code]) {
      const row = matchRequirements(FILE_FOR[c.code].ask, documents, now)[0];
      if (!row || !row.matchedDocuments.some(d => d.ok)) { missing.push({ label: `ملف ${FILE_FOR[c.code].label}`, why: row?.matchedDocuments.length ? 'الملف المرفوع منتهٍ أو غير جاهز' : 'المعلومة مسجلة، لكن لا ملف مرفوع', recorded: true, href: FIX.documents, code: '' }); continue; }
    }
    if (c.status === 'جاهز') ready.push(label);
    else missing.push({ label, why: c.status === 'ينقص' ? c.detail : 'غير موثّق في ملف جاهزية قلبي', recorded: c.status === 'ينقص', href: c.code === 'partner-registration' ? '' : FIX.profile, code: c.code });
  }
  // Documents the announcement names that no fact covers (a budget, a proposal, a plan…).
  const rows = matchRequirements(opportunity.requirements, documents, now).filter(r => r.groups.length && !r.groups.every(g => COVERED_GROUPS.has(g)));
  const manual = matchRequirements(opportunity.requirements, documents, now).filter(r => !r.groups.length).length;
  for (const r of rows) {
    const label = r.groups.filter(g => !COVERED_GROUPS.has(g)).join(' / ');
    if (r.status.startsWith('متوفرة')) ready.push(label);
    else if (!missing.some(m => m.label === label)) missing.push({ label, why: r.status === 'غير مسجلة' ? 'لا وثيقة مسجلة' : r.status, recorded: r.status !== 'غير مسجلة', href: FIX.documents, code: '' });
  }
  // A passed deadline closes the window, whatever the recorded status says.
  const passed = /^20\d{2}-\d{2}-\d{2}$/.test(String(opportunity.deadline || '')) && opportunity.deadline < today;
  const window = passed ? 'مغلق' : opportunity.windowStatus || 'يحتاج تحقق';
  let level, label;
  if (missing.length) { level = 'missing'; label = `ينقصنا: ${missing.map(m => m.label).join('، ')}`; }
  else if (window === 'مغلق') { level = 'ready-closed'; label = passed ? 'جاهزون؛ لكن الموعد النهائي انقضى — نتقدم في الدورة القادمة' : 'جاهزون؛ النافذة مغلقة الآن — نتقدم في الدورة القادمة'; }
  else if (manual) { level = 'ready-check'; label = `جاهزون فيما طابقه النظام؛ ${manual === 1 ? 'بند واحد' : `${manual} بنود`} من الإعلان يراجعها الفريق`; }
  else if (window === 'مفتوح') { level = 'ready'; label = 'جاهزون للتقديم الآن'; }
  else { level = 'ready-check'; label = 'جاهزون للتقديم؛ تأكد من فتح النافذة في المصدر'; }
  return {
    level, label, missing, ready: [...new Set(ready)], window,
    manualReview: manual,
    basis: 'من بيانات ملف الجاهزية والوثائق المسجلة وشروط الجهة ونص الإعلان؛ يؤكدها الفريق قبل الإرسال.',
  };
}

module.exports = { opportunityVerdict, codesFromText, CORE };
