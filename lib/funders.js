'use strict';
// Funders confirmed in the December 2026 funder review
// (reports/الجهات المانحة المناسبة لجمعية قلبي.md). Every value below comes from the
// funder's official page as cited in that report; unknowns stay «غير معلن».
// «النمط السابق» is a past pattern, never a deadline.
const { normalizeName, urlHost, riyadhDate } = require('./core');

const SEED_ID = 'funders-2026-12';
const REVIEW = 'مراجعة ديسمبر 2026 (تقرير الجهات المانحة)';
const REGISTRATION_STATUSES = ['غير معروف', 'غير مسجلين', 'قيد القبول', 'شريك معتمد'];

// Eligibility codes the system can check against Qalbi's profile.
const ELIGIBILITY_LABELS = {
  licence: 'ترخيص الجمعية ساري',
  'ncnp-updated': 'بيانات الجمعية محدّثة في بوابة المركز الوطني',
  'governance-80': 'درجة الحوكمة 80% فأكثر',
  audited: 'قوائم مالية مدققة لآخر سنة',
  vat: 'التسجيل في ضريبة القيمة المضافة',
  'donation-permit': 'تصريح ساري لتلقي التبرعات',
  bank: 'حساب بنكي باسم الجمعية',
  'board-6m': 'مجلس إدارة على رأس العمل منذ 6 أشهر على الأقل',
  'partner-registration': 'التسجيل المسبق شريكًا في بوابة الجهة',
};

const FUNDERS = [
  {
    key: 'saudihef', priority: 'أ',
    'الجهة': 'صندوق الوقف الصحي (ومنصة شفاء)',
    'التصنيف': 'صندوق وقفي صحي وطني',
    'طبيعة المسار': 'منح صحية للجمعيات وشراكة علاجية',
    'نوع الدعم': 'منح برامج صحية؛ تمويل علاج المرضى غير القادرين عبر منصة شفاء والجمعيات الشريكة',
    'مجالات الدعم': 'برامج منح صحية مرقمة للجمعيات الصحية؛ منصة شفاء لعلاج المرضى غير القادرين؛ محافظ علاجية (مثل الغسيل الكلوي)',
    'النطاق الجغرافي': 'وطني',
    'قناة التقديم': 'بوابة منح الصندوق للبرامج؛ الشراكة في شفاء بمراسلة الصندوق',
    'رابط التقديم': 'mailto:partner@saudihef.org.sa',
    'رابط الموقع الرسمي': 'https://saudihef.org.sa/',
    'رابط مصدر الرصد': 'https://saudihef.org.sa/news',
    'دورة التقديم': 'برامج منح مرقمة؛ السادسة (يناير 2025) موّلت 26 جمعية صحية، والسابعة (25 سبتمبر – 2 أكتوبر 2025) لمسار الإدمان فقط. الدورة القادمة غير معلنة.',
    'النمط السابق': 'برامج منح غير منتظمة الموعد؛ آخرها سبتمبر–أكتوبر 2025',
    'الموعد النهائي': 'غير معلن',
    'أبرز المتطلبات': 'التسجيل في بوابة منح الصندوق؛ مجلس إدارة على رأس العمل منذ 6 أشهر على الأقل (شرط الدورة السابعة)؛ شروط الانضمام إلى شفاء غير منشورة',
    eligibility: ['licence', 'board-6m', 'partner-registration'],
    'الخطوة التالية': 'مراسلة partner@saudihef.org.sa لطلب الانضمام إلى شفاء جمعيةً شريكة لحالات القسطرة والجراحة، وطلب دليل برنامج المنح القادم',
    'المصدر/التحقق': `${REVIEW}: saudihef.org.sa/news`,
  },
  {
    key: 'rf', priority: 'أ',
    'الجهة': 'مؤسسة سليمان بن عبدالعزيز الراجحي الخيرية',
    'التصنيف': 'مؤسسة مانحة أهلية',
    'طبيعة المسار': 'منح لشركاء من الجهات الخيرية',
    'نوع الدعم': 'منح مشاريع (منتج الخدمات الصحية ومنتج الأجهزة الطبية)',
    'مجالات الدعم': 'برنامج الاحتياجات الأساسية: الخدمات الصحية (عمليات جراحية، فحص مبكر، أدوية، نقل مرضى) والأجهزة الطبية',
    'النطاق الجغرافي': 'داخل المملكة',
    'قناة التقديم': 'بوابة المنح للشركاء المسجلين',
    'رابط التقديم': 'https://grants.rf.org.sa/',
    'رابط التسجيل': 'https://grants.rf.org.sa/',
    'رابط الموقع الرسمي': 'https://rf.org.sa/',
    'رابط مصدر الرصد': 'https://rf.org.sa/news/',
    'دورة التقديم': 'الفترة الأولى 1448هـ/2027: تحديث بيانات الشركاء 1–10 نوفمبر 2026، واستقبال المشاريع 11–19 نوفمبر 2026 (أُغلقت). الفترة الثانية غير معلنة.',
    'النمط السابق': 'فترات منح سنوية؛ الأولى لعام 2027 كانت في نوفمبر 2026',
    'الموعد النهائي': 'غير معلن للفترة الثانية',
    'أبرز المتطلبات': 'جهة خيرية مرخصة داخل المملكة؛ قوائم مالية مدققة؛ التسجيل في ضريبة القيمة المضافة؛ تصريح تلقي التبرعات؛ لا دعم للأفراد؛ مدة المشروع 6 أشهر كحد أقصى من استلام المنحة',
    eligibility: ['licence', 'audited', 'vat', 'donation-permit', 'partner-registration'],
    unitCosts: [{ item: 'عملية جراحية', amount: 10000, unit: 'ريال للحالة', note: 'قيمة مرجعية من دليل منتج الخدمات الصحية 1448هـ (rf.org.sa/d/3373)؛ نص الملف متداخل، أكّدها من الدليل' }],
    'الخطوة التالية': 'التسجيل أو تحديث سجل الشريك في grants.rf.org.sa قبل الفترة الثانية، وتجهيز مشروع جراحة وقسطرة بقالب المنتج',
    'المصدر/التحقق': `${REVIEW}: rf.org.sa (إعلان 30 أكتوبر 2026 ودليل المنتج)`,
  },
  {
    key: 'rajhifoundation', priority: 'أ',
    'الجهة': 'مؤسسة عبدالله بن عبدالعزيز الراجحي الخيرية',
    'التصنيف': 'مؤسسة مانحة أهلية',
    'طبيعة المسار': 'منح مشاريع للجهات الخيرية',
    'نوع الدعم': 'منح مشاريع',
    'مجالات الدعم': 'الخدمات الصحية ضمن مجالاتها، ومنها دعم الوصول إلى الخدمات الصحية',
    'النطاق الجغرافي': 'غير معلن',
    'قناة التقديم': 'بوابة إلكترونية للجهات بعد تسجيل الجهة',
    'رابط التقديم': 'https://next.rajhifoundation.org/login',
    'رابط التسجيل': 'https://rajhifoundation.org/entity-registration/',
    'رابط الموقع الرسمي': 'https://rajhifoundation.org/',
    'رابط مصدر الرصد': 'https://rajhifoundation.org/project-registration/',
    'دورة التقديم': 'الأسئلة الشائعة: تفتح البوابة في يوليو وأغسطس من كل عام.',
    'النمط السابق': 'تفتح البوابة عادة في يوليو–أغسطس (حسب الأسئلة الشائعة)',
    'الموعد النهائي': 'غير معلن',
    'أبرز المتطلبات': 'تسجيل الجهة مسبقًا؛ الجهات الخيرية فقط؛ حجم المنح غير معلن',
    eligibility: ['licence', 'partner-registration'],
    'الخطوة التالية': 'تسجيل الجهة الآن، ومراسلة Info@rajhifoundation.org للتأكد من قبول مشاريع مرضى القلب',
    'المصدر/التحقق': `${REVIEW}: rajhifoundation.org/faq`,
  },
  {
    key: 'asf-subaie', priority: 'ب',
    'الجهة': 'مؤسسة عبدالله بن إبراهيم السبيعي الخيرية',
    'التصنيف': 'مؤسسة مانحة أهلية',
    'طبيعة المسار': 'منح مشاريع بفترات',
    'نوع الدعم': 'منح مشاريع',
    'مجالات الدعم': 'الصحة أحد مجالات المنح الاثني عشر',
    'النطاق الجغرافي': 'وطني',
    'قناة التقديم': 'نظام يسر (تفعيل العضوية خلال 3 أيام عمل)',
    'رابط التقديم': 'https://asf.org.sa/ar/apply',
    'رابط الموقع الرسمي': 'https://asf.org.sa/ar/',
    'رابط مصدر الرصد': 'https://asf.org.sa/ar/apply',
    'دورة التقديم': 'تعمل بفترات تُعلن في حسابها الرسمي (@ASFcharity)؛ آخر فترة مرصودة: الثالثة من 2025. مواعيد 2026/2027 غير معلنة.',
    'النمط السابق': 'عدة فترات في السنة تُعلن في حسابها الرسمي',
    'الموعد النهائي': 'غير معلن',
    'أبرز المتطلبات': 'جهة داخل المملكة مرخصة نظاميًا؛ المشروع ضمن نطاق الجمعية ومجالات المنح المعتمدة؛ حساب بنكي باسم الجمعية',
    eligibility: ['licence', 'bank', 'partner-registration'],
    'الخطوة التالية': 'تفعيل العضوية في نظام يسر الآن، ثم متابعة إعلان الفترة القادمة',
    'المصدر/التحقق': `${REVIEW}: asf.org.sa/ar/apply`,
  },
  {
    key: 'ghoroos', priority: 'ب',
    'الجهة': 'غُروس (مؤسسة محمد إبراهيم السبيعي وأولاده)',
    'التصنيف': 'مؤسسة مانحة أهلية',
    'طبيعة المسار': 'منح عبر بوابة المنح',
    'نوع الدعم': 'منح مشاريع',
    'مجالات الدعم': 'أخبارها تذكر تمويل عمليات لمرضى غير قادرين وشراء أجهزة طبية بالشراكة مع جمعيات صحية؛ قائمة المجالات المعتمدة غير منشورة',
    'النطاق الجغرافي': 'غير معلن',
    'قناة التقديم': 'بوابة المنح',
    'رابط التقديم': 'https://fund.ghoroos.sa/',
    'رابط الموقع الرسمي': 'https://ghoroos.sa/',
    'رابط مصدر الرصد': 'https://ghoroos.sa/%d8%a8%d9%88%d8%a7%d8%a8%d8%a9-%d8%a7%d9%84%d9%85%d9%86%d8%ad/',
    'دورة التقديم': 'غير معلنة',
    'النمط السابق': 'غير معروف',
    'الموعد النهائي': 'غير معلن',
    'أبرز المتطلبات': 'درجة حوكمة 80% فأكثر من وزارة الموارد البشرية؛ التسجيل في البوابة',
    eligibility: ['licence', 'governance-80', 'partner-registration'],
    'الخطوة التالية': 'التأكد من درجة الحوكمة ثم التسجيل، ومراسلة ghoroos@masic.com.sa عن قبول جراحات القلب',
    'المصدر/التحقق': `${REVIEW}: ghoroos.sa (بوابة المنح)`,
  },
  {
    key: 'aat', priority: 'ب',
    'الجهة': 'مؤسسة عبدالله بن عبدالمحسن الثميري الأهلية',
    'التصنيف': 'مؤسسة أهلية',
    'طبيعة المسار': 'منح عبر بوابة',
    'نوع الدعم': 'منح مشاريع',
    'مجالات الدعم': 'دعم المبادرات الصحية والمساهمة في تكاليف العلاج للمرضى المحتاجين',
    'النطاق الجغرافي': 'غير معلن',
    'قناة التقديم': 'بوابة المنح',
    'رابط التقديم': 'https://sys.aat.sa/',
    'رابط الموقع الرسمي': 'https://aat.sa/',
    'رابط مصدر الرصد': 'https://aat.sa/pages/%D8%B1%D8%AD%D9%84%D8%A9-%D8%A7%D9%84%D9%85%D9%86%D8%AD/',
    'دورة التقديم': 'غير معلنة؛ صفحة «رحلة المنح» تحتاج قراءة',
    'النمط السابق': 'غير معروف',
    'الموعد النهائي': 'غير معلن',
    'أبرز المتطلبات': 'غير منشورة في الصفحة الرئيسية؛ راجع صفحة رحلة المنح',
    eligibility: ['licence', 'partner-registration'],
    'الخطوة التالية': 'قراءة صفحة رحلة المنح وتسجيل الجمعية في البوابة',
    'المصدر/التحقق': `${REVIEW}: aat.sa`,
  },
  {
    key: 'ehsan', priority: 'ب',
    'الجهة': 'منصة إحسان',
    'التصنيف': 'منصة تبرع وطنية',
    'طبيعة المسار': 'منصة تبرع (ليست منحة)',
    'نوع الدعم': 'إدراج مشاريع الجمعية للتبرع العام',
    'مجالات الدعم': 'الرعاية الصحية من فئات المشاريع؛ لا تُقتطع تكاليف تشغيل من التبرعات (الأسئلة الشائعة)',
    'النطاق الجغرافي': 'وطني',
    'قناة التقديم': 'بوابة خدمات الجهات الخيرية',
    'رابط التقديم': 'https://partner.ehsan.sa/',
    'رابط التسجيل': 'https://partner.ehsan.sa/',
    'رابط الموقع الرسمي': 'https://ehsan.sa/',
    'دورة التقديم': 'تسجيل مستمر',
    'النمط السابق': 'مفتوح طوال العام',
    'الموعد النهائي': 'لا ينطبق',
    'أبرز المتطلبات': 'شروط الانضمام التفصيلية غير منشورة؛ يُراسل charity@ehsan.sa',
    eligibility: ['licence', 'donation-permit', 'partner-registration'],
    'الخطوة التالية': 'التسجيل عبر partner.ehsan.sa وإدراج مشاريع القلب تحت الرعاية الصحية',
    'المصدر/التحقق': `${REVIEW}: ehsan.sa`,
  },
];

// Internal plan dates (not funder deadlines).
const SEED_TASKS = [
  { title: 'تحديث بيانات الترخيص والجمعية في بوابة المركز الوطني', dueDate: '2026-12-14', notes: 'صندوق دعم الجمعيات يُسقط الأهلية عن الجمعية غير المحدّثة بياناتها. الترخيص ساري بتأكيد الجمعية.' },
  { title: 'تجديد تصريح التبرع الإلكتروني (qalbi.sa والمتجر) وتسليم التقارير المتأخرة', relatedType: 'ترخيص', relatedId: 'donation-site-license', dueDate: '2026-12-14', notes: 'صفحة المركز الوطني العامة تُظهر انتهاء التصريحين وتأخر التقارير. سليمان الراجحي وإحسان تشترطان تصريحًا ساريًا.' },
  { title: 'مراسلة صندوق الوقف الصحي لطلب الانضمام إلى شفاء', funder: 'saudihef', dueDate: '2026-12-15', notes: 'partner@saudihef.org.sa — اطلب شروط الانضمام ودليل برنامج المنح القادم، واقترح محفظة عمليات قلب وقسطرة.' },
  { title: 'التسجيل شريكًا في بوابة منح سليمان الراجحي', funder: 'rf', dueDate: '2026-12-20', notes: 'grants.rf.org.sa — قبل الفترة الثانية لعام 2027 (موعدها غير معلن).' },
  { title: 'تسجيل الجهة في بوابة عبدالله الراجحي', funder: 'rajhifoundation', dueDate: '2026-12-31', notes: 'rajhifoundation.org/entity-registration — البوابة تفتح عادة يوليو–أغسطس.' },
  { title: 'تفعيل عضوية نظام يسر لدى مؤسسة عبدالله السبيعي', funder: 'asf-subaie', dueDate: '2026-12-31', notes: 'asf.org.sa/ar/apply — التفعيل يستغرق حتى 3 أيام عمل.' },
  { title: 'التحقق من درجة الحوكمة ثم التسجيل في غُروس', funder: 'ghoroos', dueDate: '2026-12-31', notes: 'الشرط: 80% فأكثر.' },
  { title: 'التسجيل في منصة إحسان وإدراج مشاريع القلب', funder: 'ehsan', dueDate: '2026-12-31', notes: 'partner.ehsan.sa' },
  { title: 'قراءة رحلة المنح لدى الثميري والتسجيل', funder: 'aat', dueDate: '2027-01-15', notes: 'aat.sa — مسار صريح لتكاليف علاج المرضى.' },
  { title: 'طلب تصريح حملة رمضان 1448هـ', dueDate: '2027-01-10', notes: 'يلزم قرار مجلس الإدارة، والحساب البنكي المعتمد، والموازنة السنوية، والمبلغ المستهدف والمدة وخطة الصرف. القرار خلال 30 يومًا من الطلب.' },
  { title: 'قائمة شركات للتواصل قبل رمضان (مصرف الراجحي ثم أرامكو)', dueDate: '2027-01-15', notes: 'الشركات لا تفتح بوابات؛ أرسل ملف مشروع بتكلفته إلى إدارة المسؤولية الاجتماعية. سجّل التواصل في الشركاء.' },
];

// Companies and platforms tracked as outreach (no application portal).
const SEED_PARTNERS = [
  { name: 'مصرف الراجحي · المسؤولية الاجتماعية', kind: 'شركة (مسؤولية اجتماعية)', channel: 'إدارة المسؤولية الاجتماعية', status: 'لم يبدأ التواصل', provided: '', need: 'عمليات القسطرة والجراحة', notes: 'الصحة محور معلن في مسؤوليته الاجتماعية؛ لا بوابة تقديم معلنة. أرسل ملف مشروع بتكلفته.' },
  { name: 'أرامكو السعودية · المواطنة', kind: 'شركة (مسؤولية اجتماعية)', channel: 'إدارة المسؤولية الاجتماعية', status: 'لم يبدأ التواصل', provided: '', need: '', notes: 'الصحة من مجالاتها؛ الشرط المعلن تسجيل الجمعية رسميًا؛ تختار الجمعيات بنهجها؛ حملة رمضان ومطابقة تبرعات الموظفين.' },
  { name: 'منصة إحسان · مشاريع قلبي المدرجة', kind: 'منصة تبرع', channel: 'partner.ehsan.sa', status: 'لم تُدرج بعد', provided: '', need: '', notes: 'سجّل كل مشروع يُدرج: رابطه والمستهدف والمجموع بتاريخ التحقق.' },
];

function evaluateEligibility(codes, profile = {}, context = {}) {
  const facts = profile.facts || {};
  const today = context.today || riyadhDate();
  const yearsAgo = (iso, months) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10) <= today; };
  return (codes || []).filter(code => ELIGIBILITY_LABELS[code]).map(code => {
    let status = 'غير مسجل', detail = 'سجّل المعلومة في ملف جاهزية قلبي.';
    if (code === 'licence' && facts.licenceStatus) { status = facts.licenceStatus === 'ساري' ? 'جاهز' : 'ينقص'; detail = facts.licenceNote || facts.licenceStatus; }
    if (code === 'ncnp-updated' && facts.ncnpUpdatedAt) { const fresh = !yearsAgo(facts.ncnpUpdatedAt, 12); status = fresh ? 'جاهز' : 'ينقص'; detail = `حُدّثت في ${facts.ncnpUpdatedAt}${fresh ? '' : ' (مضى أكثر من سنة؛ حدّثها)'}`; }
    if (code === 'governance-80' && facts.governanceScore !== undefined && facts.governanceScore !== '') { const score = Number(facts.governanceScore); status = score >= 80 ? 'جاهز' : 'ينقص'; detail = `الدرجة المسجلة ${score}%${facts.governanceYear ? ` (${facts.governanceYear})` : ''}`; }
    if (code === 'audited' && facts.auditedYear) { const year = Number(String(facts.auditedYear).match(/\d{4}/)?.[0]); const fresh = year >= Number(today.slice(0, 4)) - 1; status = fresh ? 'جاهز' : 'ينقص'; detail = `آخر قوائم مدققة: ${facts.auditedYear}${fresh ? '' : ' (تطلب الجهات عادة السنة المالية الأخيرة)'}`; }
    if (code === 'vat' && facts.vatRegistered) { status = facts.vatRegistered === 'نعم' ? 'جاهز' : 'ينقص'; detail = facts.vatRegistered === 'نعم' ? 'مسجلة' : 'غير مسجلة'; }
    if (code === 'bank' && facts.bankAccount) { status = facts.bankAccount === 'نعم' ? 'جاهز' : 'ينقص'; detail = facts.bankAccount === 'نعم' ? 'متوفر' : 'غير متوفر'; }
    if (code === 'board-6m' && facts.boardTermStart) { status = yearsAgo(facts.boardTermStart, 6) ? 'جاهز' : 'ينقص'; detail = `بداية دورة المجلس ${facts.boardTermStart}`; }
    if (code === 'donation-permit') {
      const permit = context.permitStatus || '';
      if (permit) { status = /ساري|نشط/.test(permit) && !/منته/.test(permit) ? 'جاهز' : 'ينقص'; detail = `حسب صفحة المركز الوطني: ${permit}`; }
    }
    if (code === 'partner-registration') {
      const reg = context.registrationStatus || 'غير معروف';
      status = reg === 'شريك معتمد' ? 'جاهز' : reg === 'غير معروف' ? 'غير مسجل' : 'ينقص';
      detail = reg === 'غير معروف' ? 'حدّث حالة التسجيل في صفحة الجهة.' : reg;
    }
    return { code, label: ELIGIBILITY_LABELS[code], status, detail };
  });
}

function funderRecord(seed, id, now) {
  const { key, priority, eligibility, unitCosts, ...fields } = seed;
  return {
    id, seedKey: key, ...fields,
    'المدينة': fields['النطاق الجغرافي'] || 'غير محدد',
    'ملاءمة قلبي': 'مناسبة حسب مراجعة ديسمبر 2026؛ يؤكدها الفريق',
    'طريقة الرصد': fields['رابط مصدر الرصد'] ? 'آلي' : 'يدوي',
    'ملاحظة الرصد': fields['رابط مصدر الرصد'] ? '' : 'لا صفحة إعلانات مناسبة للرصد الآلي؛ راجع الموقع يدويًا.',
    'الأولوية': priority, 'الحالة': 'بحث وتحقق', 'نافذة مفتوحة الآن؟': 'غير محدد',
    'المتابعة القادمة': '', 'المسؤول': '', 'رابط التقديم كما ورد': '', 'رابط التسجيل': fields['رابط التسجيل'] || '',
    'رابط مصدر الرصد': fields['رابط مصدر الرصد'] || '', 'حالة التقديم': 'غير موثق في ملف المتابعة', 'آخر تحقق': '',
    'حالة التسجيل لدى الجهة': 'غير معروف', 'صاحب الحساب في البوابة': '',
    'شروط الأهلية': eligibility.join(','), unitCosts: unitCosts || [],
    createdAt: now,
  };
}

/**
 * Adds the reviewed funders, plan tasks and outreach records once. Existing records
 * with the same name or website are left untouched. Returns a summary of what was added.
 */
function applyFunderSeed(db, { fixedDonors = [], now = new Date().toISOString(), newId }) {
  db.seeds = Array.isArray(db.seeds) ? db.seeds : [];
  if (db.seeds.includes(SEED_ID)) return { applied: false, added: { funders: 0, tasks: 0, partners: 0 } };
  const added = { funders: 0, tasks: 0, partners: 0 };
  const all = () => [...fixedDonors, ...(db.customDonors || [])].map(item => ({ ...item, ...(db.donorUpdates?.[String(item.id)] || {}) }));
  const keyToId = {};
  for (const seed of FUNDERS) {
    const existing = all().find(item => normalizeName(item['الجهة']) === normalizeName(seed['الجهة']) || (urlHost(item['رابط الموقع الرسمي']) && urlHost(item['رابط الموقع الرسمي']) === urlHost(seed['رابط الموقع الرسمي'])));
    if (existing) { keyToId[seed.key] = existing.id; continue; }
    const id = Math.max(31, ...all().map(item => Number(item.id) || 0)) + 1;
    db.customDonors.push(funderRecord(seed, id, now));
    keyToId[seed.key] = id; added.funders++;
  }
  for (const task of SEED_TASKS) {
    if (db.tasks.some(item => normalizeName(item.title) === normalizeName(task.title))) continue;
    const funderId = task.funder && keyToId[task.funder] ? String(keyToId[task.funder]) : '';
    const relatedType = funderId ? 'جهة دعم' : task.relatedType || '', relatedId = funderId || task.relatedId || '';
    if (relatedId && db.tasks.some(item => item.status !== 'مكتملة' && item.relatedType === relatedType && String(item.relatedId) === relatedId)) continue;
    db.tasks.push({ id: newId(), title: task.title, relatedType, relatedId, dueDate: task.dueDate, owner: '', status: 'جديدة', notes: task.notes, source: SEED_ID, createdAt: now, updatedAt: now });
    added.tasks++;
  }
  for (const partner of SEED_PARTNERS) {
    if (db.partners.some(item => normalizeName(item.name) === normalizeName(partner.name))) continue;
    db.partners.push({ id: newId(), contactName: '', contactRole: '', lastContact: '', nextFollowup: '', ...partner, source: SEED_ID, createdAt: now, updatedAt: now });
    added.partners++;
  }
  db.seeds.push(SEED_ID);
  return { applied: true, added };
}

// Funders listed in the public directory of almonasib.sa that had no record here (December 2026). Only what that page
// or the funder's own site says is written; the rest stays «غير معلن» for the team to complete.
const ANNOUNCED_SEED_ID = 'announced-funders-2026-12';
const CSR = 'مسؤولية اجتماعية', GRANTS = 'جهة مانحة';
const ANNOUNCED = [
  { name: 'الشركة السعودية للصناعات الدوائية والمستلزمات الطبية (سبيماكو)', type: CSR, site: 'https://spimaco.com.sa/', email: 'info@spimaco.sa', cycle: 'أوقات الإعلان عن استقبال مشروعات المنح' },
  { name: 'ديم للمنح التنموي', type: GRANTS, site: 'https://www.deem-ngos.org/', email: 'Deem@majlis-ngos.org.sa', cycle: 'أوقات الإعلان عن استقبال مشروعات المنح' },
  { name: 'المنصة الوطنية للمسؤولية الاجتماعية', type: CSR, site: 'https://csr.sdp.gov.sa/', cycle: 'طوال العام' },
  { name: 'مؤسسة سقاية الأهلية', type: GRANTS, site: 'https://associations.sekaya.org.sa/registration', portal: 'https://associations.sekaya.org.sa/registration', manual: true, cycle: 'أوقات الإعلان عن استقبال مشروعات المنح' },
  { name: 'الجمعية السعودية للمحاكاة الصحية', type: CSR, email: 'info@saudissh.org', cycle: 'طوال العام' },
  { name: 'مؤسسة اللؤلؤة الوقفية', type: GRANTS, site: 'https://allulwah.org/', email: 'info@allulwah.org', cycle: 'طوال العام' },
  { name: 'مجموعة المرجان', type: CSR, site: 'https://almurjan.com/', email: 'info@almurjan.com', cycle: 'طوال العام' },
  { name: 'وقف محمد بن عبدالرحمن الربدي', type: GRANTS, site: 'https://alrebdi.sa/', portal: 'https://alrebdi.sa/', email: 'mobadarat@alrebdi.org', cycle: 'أوقات الإعلان عن استقبال مشروعات المنح' },
  { name: 'وقف إبراهيم سليم', type: GRANTS, site: 'https://sys.salimwaqf.sa/', portal: 'https://sys.salimwaqf.sa/', manual: true, cycle: 'غير معلن' },
];
// Portals the announcements gave for funders already here. Filled only where the team wrote nothing.
const PORTALS = [
  { match: 'الملوان', 'رابط التقديم': 'https://gate.almalwan.org/register', 'رابط الموقع الرسمي': 'https://almalwan.org/' },
  { match: 'علي بن حسين بن حمران', 'رابط التقديم': 'https://sys.abh.org.sa/' },
  { match: 'بغلف الظافر', 'رابط التقديم': 'https://subsb054.grants.mytts.sa/login' },
];
function applyAnnouncedFunders(db, { fixedDonors = [], now = new Date().toISOString() } = {}) {
  db.seeds = Array.isArray(db.seeds) ? db.seeds : [];
  const added = { funders: 0, portals: 0 };
  if (db.seeds.includes(ANNOUNCED_SEED_ID)) return { applied: false, added };
  db.donorUpdates = db.donorUpdates || {};
  const all = () => [...fixedDonors, ...(db.customDonors || [])].map(item => ({ ...item, ...(db.donorUpdates[String(item.id)] || {}) }));
  for (const f of ANNOUNCED) {
    if (all().some(item => normalizeName(item['الجهة']) === normalizeName(f.name) || (f.site && urlHost(item['رابط الموقع الرسمي']) === urlHost(f.site)))) continue;
    const id = Math.max(31, ...all().map(item => Number(item.id) || 0)) + 1;
    db.customDonors.push({ ...funderRecord({ key: `announced-${id}`, priority: '', eligibility: [], 'الجهة': f.name, 'التصنيف': f.type, 'طبيعة المسار': 'يحتاج تصنيف من المصدر الرسمي', 'نوع الدعم': 'غير محدد', 'مجالات الدعم': '', 'قناة التقديم': f.email ? `البريد: ${f.email}` : 'غير معلن', 'رابط التقديم': f.portal || (f.email ? `mailto:${f.email}` : ''), 'رابط الموقع الرسمي': f.site || '', 'رابط مصدر الرصد': f.manual ? '' : f.site || '', 'دورة التقديم': f.cycle, 'الموعد النهائي': 'غير معلن', 'أبرز المتطلبات': 'غير معلن', 'الخطوة التالية': 'تأكيد ملاءمتها لقلبي وطريقة التقديم من الجهة', 'المصدر/التحقق': 'دليل الجهات المانحة العام في almonasib.sa، ديسمبر 2026؛ لم تؤكده الجهة' }, id, now), 'ملاءمة قلبي': 'يحتاج تقييم' });
    added.funders++;
  }
  for (const { match, ...links } of PORTALS) for (const item of all().filter(item => normalizeName(item['الجهة']).includes(normalizeName(match)))) {
    const own = db.donorUpdates[String(item.id)] || {};
    const fill = Object.entries(links).filter(([key]) => !own[key] && (key === 'رابط الموقع الرسمي' || !/^https?:|^mailto:/.test(item[key] || '')));
    if (fill.length) { db.donorUpdates[String(item.id)] = { ...own, ...Object.fromEntries(fill) }; added.portals++; }
  }
  db.seeds.push(ANNOUNCED_SEED_ID);
  return { applied: true, added };
}

module.exports = { ANNOUNCED_SEED_ID, ANNOUNCED, applyAnnouncedFunders, SEED_ID, FUNDERS, SEED_TASKS, SEED_PARTNERS, REGISTRATION_STATUSES, ELIGIBILITY_LABELS, evaluateEligibility, applyFunderSeed };
