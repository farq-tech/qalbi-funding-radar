'use strict';
// Qalbi's own profile: basic facts used for eligibility checks, approved answers reused
// across funder portals, and documented impact figures. Nothing here is inferred:
// a figure counts only with its source and check date.
const { text, isIsoDay } = require('./core');

const ANSWER_TEMPLATES = [
  ['about', 'نبذة عن الجمعية'],
  ['vision', 'الرؤية والرسالة والأهداف'],
  ['beneficiaries', 'الفئة المستفيدة ومعايير اختيار الحالات'],
  ['eligibility-check', 'آلية التحقق من استحقاق المريض'],
  ['hospitals', 'الشراكات مع المستشفيات ومقدمي الخدمة'],
  ['impact-method', 'منهجية قياس الأثر'],
  ['governance', 'الحوكمة والرقابة المالية'],
  ['sustainability', 'الاستدامة بعد انتهاء المنحة'],
  ['track-record', 'السوابق والإنجازات'],
];

// Public, association-confirmed precedents (7 Dec 2026). A draft until the team approves it.
const TRACK_RECORD_DRAFT = [
  'شراكة مع تجمع عسير الصحي (مركز الأمير فيصل بن خالد للقلب) وجمعية دواني لعلاج مرضى القلب غير القادرين، بدعم من قلبي. [وثّق تاريخ الاتفاقية ومبلغها من سجلات الجمعية]',
  'شراكة مع BAE Systems (مايو 2026) لتجهيز عيادة القلب في مستشفى الملك عبدالعزيز التخصصي بالطائف بأجهزة تشخيص.',
  'عقد مع مستشفى الموسى لتقديم خدمات القلب للمستفيدين.',
  'مشروع «قسطرة القلب للكبار» لخمسين مستفيدًا في الرياض، بتمويل كامل من الجمعية.',
].join('\n');

// Word for word from the association's website and profile (qalbi.sa, «الملف التعريفي»). Drafts until approved.
const OFFICIAL_DRAFTS = {
  about: 'جمعية رعاية مرضى القلب (قلبي) مسجلة في المركز الوطني لتنمية القطاع غير الربحي بترخيص من وزارة الموارد البشرية والتنمية الاجتماعية برقم (1119)، مقرها مدينة الرياض ونطاق خدماتها المملكة العربية السعودية. أسسها نخبة من أساتذة الجامعات والأطباء الاستشاريين في تخصص أمراض وجراحة القلب لدى الأطفال والكبار، وتقدم خدماتها الصحية عبر ثلاثة مسارات: العلاج والوقاية والتوعية، بالتعاون مع المحسنين، وبشراكات غير ربحية مع المؤسسات الخيرية والمستشفيات والمراكز الصحية في القطاعين الحكومي والأهلي.\nمشاريعها: عمليات قسطرة القلب للكبار، عمليات جراحة القلب للكبار، جراحة وقسطرة القلب للصغار، عيادة قلبي، عربة قلبي، البرنامج التوعوي والتثقيفي، المستلزمات العلاجية، أدوية مرضى القلب، جائزة قلبي.\n[المصدر: qalbi.sa والملف التعريفي للجمعية]',
  vision: 'الرؤية: النموذج المتميز في توفير الخدمات المتقدمة لمرضى القلب.\nالرسالة: توفير خدمات وقائية وعلاجية وتوعوية لمرضى القلب.\nالقيم: مهنية، عطاء، رعاية.\nالأهداف:\n1. المساهمة في تقديم خدمات علاجية لمرضى القلب المحتاجين.\n2. المساهمة في التثقيف وزيادة الوعي في مجال أمراض القلب.\n3. تقديم الدعم لمرضى القلب وذويهم.\n4. دعم البحوث العلمية في مجال أمراض القلب.\n[المصدر: qalbi.sa]',
  'eligibility-check': 'خارطة الخدمات الصحية كما في الملف التعريفي للجمعية: التقديم الإلكتروني لطلب العلاج، ثم مسح اجتماعي وتدقيق الطلب، ثم تشخيص الحالة وتقييمها من اللجنة الطبية، ثم إرسال تعميد المريض إلى شريك الخدمة الصحية، ثم التدخل العلاجي، ثم متابعة المريض بعد العلاج والخدمات الاجتماعية، وقياس رضا المستفيد ورفع تقرير للداعم.\n[المصدر: الملف التعريفي للجمعية على qalbi.sa]',
};
const DRAFTS = { ...OFFICIAL_DRAFTS, 'track-record': TRACK_RECORD_DRAFT };

const FACT_FIELDS = {
  licenceStatus: ['ساري', 'منتهٍ', ''],
  vatRegistered: ['نعم', 'لا', ''],
  bankAccount: ['نعم', 'لا', ''],
};

function defaultProfile() {
  return {
    facts: { licenceStatus: 'ساري', licenceNote: 'ساري بتأكيد الجمعية (7 ديسمبر 2026)؛ يلزم تحديث بياناته في البوابات' },
    answers: ANSWER_TEMPLATES.map(([key, label]) => ({ key, label, text: DRAFTS[key] || '', status: DRAFTS[key] ? 'مسودة' : 'فارغ', approvedBy: '', updatedAt: '' })),
    impact: [],
  };
}

function withProfileDefaults(value) {
  const base = defaultProfile();
  const profile = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const answers = Array.isArray(profile.answers) ? profile.answers : [];
  return {
    facts: { ...base.facts, ...(profile.facts || {}) },
    // A stored answer the team never wrote (still empty) gives way to the draft from qalbi.sa.
    answers: [...base.answers.map(item => { const own = answers.find(answer => answer.key === item.key); return own && (String(own.text || '').trim() || own.status !== 'فارغ') ? own : item; }), ...answers.filter(answer => !base.answers.some(item => item.key === answer.key))],
    impact: Array.isArray(profile.impact) ? profile.impact : [],
  };
}

/** Validates a facts update. Returns { facts } or { error }. */
function factsInput(body, current = {}) {
  const facts = { ...current };
  for (const [key, allowed] of Object.entries(FACT_FIELDS)) if (Object.hasOwn(body, key)) { const value = text(body[key], 20); if (!allowed.includes(value)) return { error: 'قيمة غير صالحة في بيانات الجمعية.' }; facts[key] = value; }
  for (const key of ['ncnpUpdatedAt', 'boardTermStart', 'foundedAt']) if (Object.hasOwn(body, key)) { const value = text(body[key], 10); if (value && !isIsoDay(value)) return { error: 'صيغة التاريخ غير صحيحة.' }; facts[key] = value; }
  if (Object.hasOwn(body, 'governanceScore')) { const raw = text(body.governanceScore, 6); if (raw && !(Number(raw) >= 0 && Number(raw) <= 100)) return { error: 'درجة الحوكمة بين 0 و100.' }; facts.governanceScore = raw === '' ? '' : Number(raw); }
  for (const [key, max] of [['governanceYear', 10], ['auditedYear', 10], ['licenceNote', 300]]) if (Object.hasOwn(body, key)) facts[key] = text(body[key], max);
  return { facts };
}

/** Validates one answer update; a non-empty approver marks it approved. */
function answerInput(body, current) {
  const value = Object.hasOwn(body, 'text') ? text(body.text, 4000) : String(current?.text || '');
  const approvedBy = Object.hasOwn(body, 'approvedBy') ? text(body.approvedBy, 100) : String(current?.approvedBy || '');
  return { ...current, text: value, status: !value ? 'فارغ' : approvedBy ? 'معتمد' : 'مسودة', approvedBy: value ? approvedBy : '', updatedAt: new Date().toISOString() };
}

/** Validates an impact figure: a number with its unit, period, source and check date. */
function impactInput(body) {
  const label = text(body.label, 160), unit = text(body.unit, 40), period = text(body.period, 60), source = text(body.source, 500), checkedAt = text(body.checkedAt, 10);
  const value = Number(text(body.value, 20));
  if (!label || !Number.isFinite(value) || value < 0 || !source || !isIsoDay(checkedAt)) return { error: 'أدخل المؤشر وقيمته الرقمية ومصدره وتاريخ التحقق.' };
  return { item: { label, value, unit, period, source, checkedAt } };
}

module.exports = { ANSWER_TEMPLATES, defaultProfile, withProfileDefaults, factsInput, answerInput, impactInput };
