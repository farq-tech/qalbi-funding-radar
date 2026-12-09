'use strict';
// «حقيبة التقديم»: every document the funders' official sites ask a charity for, grouped into one list.
// Source: the official-site study (requiredDocuments, as written on each site). Each written document is
// matched by keywords to one kind; the match is automated and the original wording is kept beside it.
// Readiness comes only from Qalbi's own document register: a kind counts as ready when a register entry of
// its category is «جاهز» with a file or link and has not expired. Nothing is assumed.
const { normalizeName, daysUntil } = require('./core');

// Order matters: the first kind whose keyword appears wins (e.g. «ترخيص جمع التبرعات» before «ترخيص»).
const KINDS = [
  { id: 'donation-permit', label: 'تصريح جمع التبرعات', category: 'تصريح التبرعات الإلكتروني', keywords: ['جمع التبرعات', 'تصريح التبرعات'] },
  { id: 'governance', label: 'تقرير الحوكمة', category: 'الإفصاح السنوي', keywords: ['حوكمة'] },
  { id: 'director-id', label: 'هوية المدير التنفيذي', category: 'قرار مجلس الإدارة أو التفويض', keywords: ['هوية المدير'] },
  { id: 'bylaws', label: 'اللائحة الأساسية المعتمدة', category: 'اللائحة الأساسية', keywords: ['اللائحة الأساسية', 'النظام الأساسي', 'نظامه الأساسي'] },
  { id: 'zakat-vat', label: 'شهادتا الزكاة وضريبة القيمة المضافة', category: 'وثيقة أخرى', keywords: ['الزكاة', 'القيمة المضافة'] },
  { id: 'pledges', label: 'تعهدات وتكليف موقّعة (صحة البيانات، البريد، مدخل البيانات)', category: '', keywords: ['تعهد', 'بتكليف مدخل'] },
  { id: 'board', label: 'قرار تشكيل مجلس الإدارة ساري', category: 'قرار مجلس الإدارة أو التفويض', keywords: ['مجلس الإدارة', 'مجلس إدارة'] },
  { id: 'director', label: 'قرار تعيين المدير التنفيذي', category: 'قرار مجلس الإدارة أو التفويض', keywords: ['المدير التنفيذي'] },
  { id: 'financials', label: 'القوائم المالية المدققة (محاسب قانوني)', category: 'القوائم المالية المعتمدة', keywords: ['قوائم مالية', 'القوائم المالية', 'تقارير مالية', 'محاسب', 'مراجع الحسابات', 'مراجع حسابات', 'البيانات المالية', 'ميزانية مدققة'] },
  { id: 'bank', label: 'شهادة الآيبان باسم الجمعية', category: 'شهادة الآيبان', keywords: ['آيبان', 'ايبان', 'iban', 'بنكي', 'البنكية', 'بنكية', 'مصرفي', 'الحساب البنكي'] },
  { id: 'license', label: 'ترخيص الجمعية ساري', category: 'ترخيص الجمعية', keywords: ['ترخيص', 'تصريح', 'قرار اعتماد', 'وثائق نظامية', 'الوضع النظامي', 'وضع نظامي', 'رقم الترخيص', 'مصرح لها', 'مرخصة'] },
  { id: 'request-letter', label: 'خطاب طلب دعم رسمي موقّع ومختوم', category: 'مذكرة المشروع', keywords: ['خطاب', 'طلب خطي', 'طلب دعم', 'طلب رسمي', 'طلب تمويل'] },
  { id: 'budget', label: 'الميزانية التفصيلية للمشروع', category: 'الموازنة التقديرية', keywords: ['ميزانية', 'موازنة', 'بنود الدعم والتكلفة'] },
  { id: 'impact', label: 'خطة قياس الأثر ومؤشرات المستفيدين', category: 'مؤشرات الأثر وبيانات المستفيدين', keywords: ['قياس الأثر', 'عدد المستفيدين', 'مؤشرات'] },
  { id: 'project', label: 'ملف المشروع (وصف ودراسة وجدوى)', category: 'مذكرة المشروع', keywords: ['دراسة المشروع', 'ملف تفصيلي عن المشروع', 'استمارة المشروع', 'دراسة جدوى', 'دراسة أولية', 'وصف تفصيلي', 'كراسة', 'جدوى'] },
  { id: 'plan', label: 'خطة العمل والتنفيذ والمتابعة', category: 'الخطة التشغيلية', keywords: ['خطة عمل', 'خطة قابلة', 'خطة البرنامج', 'آلية لمتابعة', 'الخطة التنفيذية'] },
  { id: 'strategy', label: 'الخطة الاستراتيجية', category: 'الخطة الاستراتيجية', keywords: ['استراتيجية'] },
  { id: 'annual-report', label: 'التقرير السنوي وتقرير الإنجازات', category: 'التقرير السنوي', keywords: ['تقرير سنوي', 'التقرير السنوي', 'تقرير إنجازات', 'تقرير الإنجاز'] },
  { id: 'track-record', label: 'سابقة الأعمال وتقارير الدعم السابق', category: 'التقرير السنوي', keywords: ['سابقة الأعمال', 'الدعم السابق', 'المدعومة سابقا', 'سند قبض'] },
  { id: 'structure', label: 'الهيكل التنظيمي', category: 'الهيكل التنظيمي', keywords: ['الهيكل التنظيمي'] },
  { id: 'policies', label: 'اللوائح (المالية والموارد البشرية)', category: 'لائحة أو سياسة', keywords: ['لائحة', 'اللائحة'] },
  { id: 'profile', label: 'الملف التعريفي للجمعية وشعارها', category: 'الملف التعريفي للجمعية', keywords: ['ملف تعريفي', 'شعار'] },
  { id: 'contact', label: 'بيانات ممثل الجمعية وبريدها الرسمي', category: '', keywords: ['ممثل الجهة', 'شخص للتواصل', 'مدخل الحساب', 'البريد الخاص', 'بريد رسمي'] },
  { id: 'recommendation', label: 'خطاب توصية أو تزكية', category: '', keywords: ['توصية', 'تزكية'] },
  { id: 'co-funding', label: 'ما يثبت المساهمة الذاتية', category: '', keywords: ['المساهمة الذاتية'] },
].map(kind => ({ ...kind, match: kind.keywords.map(normalizeName) }));

// Written items that are not a document to gather beforehand.
const NOT_A_DOCUMENT = [
  { id: 'after', label: 'بعد القبول أو التنفيذ', match: ['بعد التنفيذ', 'بعد القبول', 'عند القبول', 'تقرير ختامي'] },
  { id: 'individual', label: 'لطلبات الأفراد', match: ['للأفراد', 'لطلبات الأفراد', 'هوية المستفيد', 'تقرير طبي', 'الهوية الوطنية'] },
  { id: 'optional', label: 'اختيارية', match: ['اختياري', 'إن وجد', 'ان وجد', 'عند الحاجة'] },
  { id: 'unstated', label: 'غير مفصّلة على الموقع العام', match: ['غير مفصلة', 'غير مفصّلة', 'غير معلن', 'غير معروضة', 'عند الدخول على النظام', 'حسب ما هو موضح'] },
  { id: 'form', label: 'نموذج يُعبّأ على موقع الجهة', match: ['نموذج', 'استمارة الطلب', 'طلب التقديم', 'النموذج الإلكتروني', 'الطلب الإلكتروني', 'تحديث الملفات', 'ملف الجهة', 'تحديث بيانات الجهة', 'ملفاتها السنوية'] },
].map(group => ({ ...group, match: group.match.map(normalizeName) }));

/** The kind of one written document, or a non-document group, or 'other'. */
function classify(textValue) {
  const n = normalizeName(textValue);
  if (!n) return { group: 'other' };
  for (const g of NOT_A_DOCUMENT.slice(0, 4)) if (g.match.some(k => n.includes(k))) return { group: g.id };
  const kind = KINDS.find(k => k.match.some(word => n.includes(word)));
  if (kind) return { group: 'kind', kind: kind.id };
  if (NOT_A_DOCUMENT[4].match.some(k => n.includes(k))) return { group: 'form' };
  return { group: 'other' };
}

function registerState(documents, category, now) {
  if (!category) return { state: 'outside', label: 'خارج سجل الوثائق' };
  const rows = (documents || []).filter(d => d.category === category);
  let best = null;
  for (const d of rows) {
    const days = daysUntil(d.expiresAt, now);
    const expired = days !== null && days < 0;
    const ready = d.status === 'جاهز' && (d.url || d.file) && !expired;
    const state = ready ? (days !== null && days <= 30 ? 'expiring' : 'ready') : expired ? 'expired' : d.status === 'قيد التحديث' ? 'updating' : 'missing';
    const rank = { ready: 4, expiring: 3, updating: 2, expired: 1, missing: 0 }[state];
    if (!best || rank > best.rank) best = { rank, state, doc: d, daysLeft: days };
  }
  if (!best) return { state: 'missing', label: 'غير مسجلة' };
  const labels = { ready: 'جاهزة', expiring: 'جاهزة وتنتهي قريبًا', updating: 'قيد التحديث', expired: 'منتهية', missing: 'غير متوفرة' };
  return { state: best.state, label: labels[best.state], documentId: best.doc.id, displayName: best.doc.displayName || '', expiresAt: best.doc.expiresAt || '' };
}

/**
 * @param {object} p
 * @param {Array<{donorId,name,standing,requiredDocuments,applicationUrl,officialSite,checkedAt}>} p.funders
 * @param {Array} p.documents Qalbi's document register
 */
function documentKit({ funders, documents, now = new Date() }) {
  const kinds = new Map(KINDS.map(k => [k.id, { id: k.id, label: k.label, category: k.category, funders: [], wording: new Set() }]));
  const out = [];
  for (const f of funders) {
    const written = (f.requiredDocuments || []).map(String).filter(Boolean);
    if (!written.length) continue;
    const need = new Set(), other = [], form = [], behind = [], optional = [];
    for (const item of written) {
      const c = classify(item);
      if (c.group === 'kind') { need.add(c.kind); kinds.get(c.kind).wording.add(item); }
      else if (c.group === 'form') form.push(item);
      else if (c.group === 'unstated') behind.push(item);
      else if (c.group === 'optional') optional.push(item);
      else if (c.group === 'other') other.push(item);
    }
    for (const id of need) kinds.get(id).funders.push({ id: f.donorId, name: f.name, standing: f.standing || '' });
    out.push({ id: f.donorId, name: f.name, standing: f.standing || '', applicationUrl: f.applicationUrl || f.officialSite || '', checkedAt: f.checkedAt || '', kinds: [...need], form, other, optional, behindLogin: behind.length > 0 });
  }
  const kindList = [...kinds.values()].filter(k => k.funders.length).map(k => ({
    id: k.id, label: k.label, category: k.category, count: k.funders.length,
    applyCount: k.funders.filter(f => f.standing === 'apply').length,
    funders: k.funders, wording: [...k.wording].slice(0, 8),
    register: registerState(documents, k.category, now),
  })).sort((a, b) => b.count - a.count || b.applyCount - a.applyCount);
  const ready = new Set(kindList.filter(k => ['ready', 'expiring'].includes(k.register.state)).map(k => k.id));
  for (const f of out) {
    f.missing = f.kinds.filter(id => !ready.has(id));
    f.complete = f.kinds.length > 0 && f.missing.length === 0 && !f.behindLogin && f.other.length === 0;
  }
  const missingKinds = kindList.filter(k => !ready.has(k.id));
  return {
    kinds: kindList,
    funders: out,
    summary: {
      funders: out.length,
      apply: out.filter(f => f.standing === 'apply').length,
      kinds: kindList.length,
      ready: kindList.length - missingKinds.length,
      completeNow: out.filter(f => f.complete).length,
      oneAway: out.filter(f => f.missing.length === 1).length,
      behindLogin: out.filter(f => f.behindLogin).length,
    },
  };
}

module.exports = { documentKit, classify, KINDS };
