'use strict';
// Application readiness: links an opportunity to a documented Qalbi project
// and matches its stated requirements to registered documents. Everything here
// is derived from recorded data; nothing is estimated or invented. Keyword
// matching is labelled as automated and must be confirmed by the team.
const { normalizeName, daysUntil, riyadhDate, isIsoDay } = require('./core');

const DOCUMENT_GROUPS = [
  { id: 'financial-statements', label: 'القوائم المالية المعتمدة', keywords: ['قوائم ماليه', 'القوائم الماليه', 'قوائم الماليه', 'ميزانيه معتمده', 'مراجع خارجي', 'تقرير المراجع'] },
  { id: 'board-minutes', label: 'محضر مجلس الإدارة', keywords: ['محضر'] },
  { id: 'budget', label: 'الموازنة التفصيلية', keywords: ['موازنه'] },
  { id: 'plan', label: 'خطة (تشغيلية/استراتيجية/تعافٍ)', keywords: ['خطه'] },
  { id: 'license', label: 'الترخيص أو شهادة التسجيل', keywords: ['ترخيص', 'شهاده تسجيل', 'شهاده التسجيل', 'سجل الجمعيه'] },
  { id: 'donation-permit', label: 'تصريح جمع التبرعات', keywords: ['تصريح'] },
  { id: 'annual-report', label: 'التقرير السنوي أو تقرير الإنجاز', keywords: ['تقرير سنوي', 'التقرير السنوي', 'تقرير الانجاز', 'تقرير الدعم السابق', 'تقرير الاثر'] },
  { id: 'governance', label: 'الحوكمة والسياسات', keywords: ['حوكمه', 'سياسه', 'سياسات', 'لائحه', 'لوائح'] },
  { id: 'zakat', label: 'شهادة الزكاة أو الضريبة', keywords: ['زكاه', 'ضريبه'] },
  { id: 'bank', label: 'بيانات الحساب البنكي', keywords: ['حساب بنكي', 'الحساب البنكي', 'ايبان', 'iban', 'خطاب البنك'] },
  { id: 'authorization', label: 'تفويض ممثل الجمعية', keywords: ['تفويض', 'مفوض'] },
  { id: 'proposal', label: 'مقترح المشروع', keywords: ['مقترح', 'نموذج المشروع', 'وصف المشروع'] },
].map(group => ({ ...group, keywords: group.keywords.map(normalizeName) }));

function splitRequirements(value) {
  return String(value || '').split(/[؛;\n•]+|\.\s+/).map(item => item.trim()).filter(item => item.length > 3).slice(0, 40);
}

function documentStatus(doc, now) {
  const days = daysUntil(doc.expiresAt, now);
  if (days !== null && days < 0) return { status: 'منتهية الصلاحية', ok: false, daysLeft: days };
  if (doc.status === 'غير متوفر') return { status: 'غير متوفرة', ok: false, daysLeft: days };
  if (doc.status === 'قيد التحديث') return { status: 'قيد التحديث', ok: false, daysLeft: days };
  if (doc.status === 'جاهز' && (doc.url || doc.file)) return { status: days !== null && days <= 30 ? 'متوفرة وتنتهي قريبًا' : 'متوفرة', ok: true, daysLeft: days };
  return { status: 'حالتها غير موثقة', ok: false, daysLeft: days };
}

function matchRequirements(requirementsText, documents, now = new Date()) {
  const docs = documents.map(doc => ({ doc, key: normalizeName(`${doc.category || ''} ${doc.displayName || ''}`) }));
  return splitRequirements(requirementsText).map(requirement => {
    const key = normalizeName(requirement);
    const groups = DOCUMENT_GROUPS.filter(group => group.keywords.some(word => key.includes(word)));
    if (!groups.length) return { requirement, groups: [], status: 'يحتاج مراجعة يدوية', matchedDocuments: [], basis: 'لم تُطابق آليًا مع فئة وثائق' };
    const matched = docs.filter(({ key: docKey }) => groups.some(group => group.keywords.some(word => docKey.includes(word)))).map(({ doc }) => ({ id: doc.id, displayName: doc.displayName, periodLabel: doc.periodLabel || '', expiresAt: doc.expiresAt || '', url: doc.url || (doc.file ? `/api/documents/${doc.id}/file` : ''), ...documentStatus(doc, now) }));
    const status = !matched.length ? 'غير مسجلة' : matched.some(item => item.ok) ? (matched.some(item => item.ok && item.daysLeft !== null && item.daysLeft <= 30) ? 'متوفرة وتنتهي قريبًا' : 'متوفرة') : matched[0].status;
    return { requirement, groups: groups.map(group => group.label), status, matchedDocuments: matched, basis: 'مطابقة نصية آلية؛ يؤكدها الفريق' };
  });
}

function needEvidence(need, now = new Date()) {
  if (!need) return null;
  const warnings = [];
  const requiredDocumented = need.requiredAmount !== null && need.requiredAmount !== undefined && need.costSource && isIsoDay(need.costSourceCheckedAt);
  const availableDocumented = need.availableAmount !== null && need.availableAmount !== undefined && need.availableAmountSource && isIsoDay(need.availableAmountCheckedAt);
  if (!requiredDocumented) warnings.push('لا يوجد مبلغ احتياج حالي موثق بمصدر وتاريخ.');
  if (need.historicalBudgetYear || need.historicalBudgetReference) warnings.push(`توجد ميزانية تاريخية${need.historicalBudgetYear ? ` (${need.historicalBudgetYear})` : ''}؛ للاستئناس فقط ولا تُستخدم كاحتياج حالي.`);
  const checked = need.costSourceCheckedAt || String(need.sourceCheckedAt || '').slice(0, 10);
  const age = isIsoDay(checked) ? -daysUntil(checked, now) : null;
  if (age !== null && age > 180) warnings.push(`آخر تحقق من بيانات المشروع قبل ${age} يومًا؛ حدّثها قبل التقديم.`);
  return {
    id: need.id, name: need.name,
    requiredAmount: requiredDocumented ? need.requiredAmount : null,
    requiredAmountSource: requiredDocumented ? need.costSource : '',
    requiredAmountCheckedAt: requiredDocumented ? need.costSourceCheckedAt : '',
    availableAmount: availableDocumented ? need.availableAmount : null,
    gap: requiredDocumented && availableDocumented ? Math.max(0, need.requiredAmount - need.availableAmount) : null,
    warnings,
  };
}

/**
 * @param {object} p
 * @param {object} p.opportunity normalised view: { title, requirements, eligibility, amount, fitCategory, fitReason, owner, nextAction, nextFollowup, stage }
 * @param {object} p.verification result of verificationState()
 * @param {object|null} p.need linked need record (team decision)
 * @param {object[]} p.documents
 */
function computeReadiness({ opportunity, verification, need, documents = [], now = new Date() }) {
  const requirements = matchRequirements(opportunity.requirements, documents, now);
  const evidence = needEvidence(need, now);
  const nextSteps = [];
  if (verification?.state === 'closed-by-deadline') nextSteps.push('انقضى الموعد النهائي؛ لا تُجهَّز إلا عند إعلان دورة جديدة من المصدر الرسمي.');
  else if (verification?.state !== 'team-verified') nextSteps.push('افتح الإعلان الرسمي وتحقق من فتح النافذة والموعد، ثم سجّل اسم المراجع.');
  if (!need) nextSteps.push('اربط الفرصة بمشروع أو احتياج موثق لقلبي قبل التجهيز.');
  else if (evidence?.warnings.length) nextSteps.push(...evidence.warnings.map(item => `المشروع المرتبط: ${item}`));
  if (!String(opportunity.requirements || '').trim()) nextSteps.push('المتطلبات غير مسجلة؛ انسخها من الإعلان الرسمي.');
  const missing = requirements.filter(item => !['متوفرة', 'متوفرة وتنتهي قريبًا', 'يحتاج مراجعة يدوية'].includes(item.status));
  if (missing.length) nextSteps.push(`استكمل ${missing.length} من الوثائق المطلوبة (غير مسجلة أو منتهية أو قيد التحديث).`);
  const expiring = requirements.filter(item => item.status === 'متوفرة وتنتهي قريبًا');
  if (expiring.length) nextSteps.push('بعض الوثائق المطابقة تنتهي خلال ٣٠ يومًا؛ جدّدها قبل الإرسال.');
  if (!String(opportunity.owner || '').trim()) nextSteps.push('حدّد مسؤول الطلب.');
  if (!String(opportunity.nextAction || '').trim() && !isIsoDay(opportunity.nextFollowup)) nextSteps.push('سجّل الخطوة التالية وموعد المتابعة.');
  nextSteps.push('الإرسال في بوابة الجهة يتم يدويًا بواسطة ممثل الجمعية المفوض؛ المرصد لا يرسل الطلبات.');
  return {
    generatedAt: now.toISOString(),
    asOf: riyadhDate(now),
    title: opportunity.title || '',
    stage: opportunity.stage || '',
    window: verification || null,
    amount: opportunity.amount ? { value: opportunity.amount, basis: 'كما ورد في المصدر أو أدخله الفريق' } : { value: null, basis: 'غير معلن؛ لا تُقدَّر قيمة المنحة' },
    eligibility: opportunity.eligibility ? { text: opportunity.eligibility, basis: 'نص الجهة كما سُجّل؛ الأهلية يقررها الفريق' } : { text: null, basis: 'شروط الأهلية غير مسجلة' },
    fit: {
      linkedNeed: need ? { id: need.id, name: need.name, basis: 'ربط من الفريق' } : null,
      automatedCategory: opportunity.fitCategory || null,
      automatedReason: opportunity.fitReason || null,
      automatedBasis: opportunity.fitCategory ? 'تصنيف نصي آلي؛ ليس حكمًا بالأهلية' : null,
    },
    need: evidence,
    requirements,
    requirementSummary: {
      total: requirements.length,
      available: requirements.filter(item => item.status.startsWith('متوفرة')).length,
      missingOrInvalid: missing.length,
      manualReview: requirements.filter(item => item.status === 'يحتاج مراجعة يدوية').length,
    },
    nextSteps,
  };
}

module.exports = { computeReadiness, matchRequirements, needEvidence, splitRequirements, DOCUMENT_GROUPS };
