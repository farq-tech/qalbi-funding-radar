// Training video for the week-1 trial, in Modern Standard Arabic. Local training copy, test data only.
// Follows the sections of «دليل استخدام مرصد قلبي».
const side = (p, t) => p.locator('aside a', { hasText: t }).first();
const btn = (p, t) => p.getByRole('button', { name: t }).first();
const caseCard = (p, code) => p.locator('article').filter({ hasText: code }).first();
const sec = (p, t) => p.getByText(t, { exact: true }).first().locator('xpath=ancestor::section[1]');

module.exports = [
  { id: 'g1', card: ['دليل الاستخدام', 'مرصد قلبي', 'استعدادًا لتجربة الأسبوع الأول'],
    say: 'مرحبًا بكم. في هذا الدليل نتعلّم استخدام مَرْصَدْ قلبي خطوةً بخطوة، استعدادًا لتجربة الأسبوع الأول.' },
  { id: 'g1a', start: 'index.html', cap: 'نسخة تدريبية ببيانات تجريبية',
    say: 'هذا العرض مسجَّل على نسخةٍ تدريبية، فيها حالاتٌ تجريبية فقط، ولا تحتوي على أي بياناتٍ حقيقية للمرضى.',
    act: async h => { await h.point(h.p.locator('#wt-badge')); } },
  { id: 'g1b', card: ['قبل أن تبدأ', 'ثلاث قواعد', 'المرصد لا يقدّم نيابةً عنك · رقم الطلب دليل التقديم · نعرض مشاريع لا حالات'],
    say: 'قبل أن نبدأ، ثلاثُ قواعد. الأولى: المَرصَد لا يُقَدِّم نيابةً عنك؛ أنت من يُقَدِّم على منصة الجهة. الثانية: رقمُ الطلب هو دليلُ التَّقْدِيم المعتمد. والثالثة: نعرض على الجهات المانحة مشاريع، لا حالاتٍ بأسماء أصحابها.' },

  { id: 'g2', card: ['أولًا', 'الدخول وصفحة اليوم', ''], say: 'أولًا: الدخول، وصفحة اليوم.' },
  { id: 'g2a', cap: 'أربعة أرقام تلخّص الوضع',
    say: 'تدخل إلى المَرصَد بحساب لوحة قلبي نفسه. وأول ما تراه صفحة اليوم: أربعة أرقام تلخّص الوضع؛ الجهات المفتوحة الآن، والجهات عالية الملاءمة، والطلبات في المسار، والحالات التي تنتظر الدعم.',
    act: async h => { await h.point(h.p.locator('nav.focus-figures')); } },
  { id: 'g2b', cap: 'خطواتك اليوم، مرتّبة حسب الأقرب إلى المال',
    say: 'وتحتها خطواتك لهذا اليوم، مرتّبةً حسب الأقرب إلى المال، ولكل خطوةٍ زرٌّ ينفّذها مباشرة.',
    act: async h => { await h.point(h.p.locator('section.focus-steps')); } },

  { id: 'g3', card: ['ثانيًا', 'الجهات والفرص', 'ابحث عن الجهة المناسبة'], say: 'ثانيًا: البحث عن الجهات والفرص.' },
  { id: 'g3a', cap: 'دليل الجهات: الأنسب لقلبي أولًا',
    say: 'في دليل الجهات تجد الجهات المانحة مرتّبةً حسب ملاءمتها لقلبي. ابحث بالاسم أو المدينة، وصفِّ النتائج حسب الملاءمة، أو حسب الجهات التي يمكن التَّقْدِيم لها الآن.',
    act: async h => { await h.click(side(h.p, 'الجهات')); await h.wait(1200); await h.point(h.p.getByPlaceholder(/ابحث بالاسم/)); await h.wait(1800); await h.point(h.p.getByText('الملاءمة لقلبي').first().locator('xpath=..')); } },
  { id: 'g3b', cap: 'صفحة الجهة: الموقع، والدعم، والشروط',
    say: 'ولكل جهةٍ صفحة، فيها موقعها الرسمي، ومجالُ دعمها، وشروطها، وطريقةُ التَّقْدِيم. وما لم يتحقّق منه الفريق يظهر عليه وسم: غيرُ متحقَّق.',
    act: async h => { await h.scrollBy(380); await h.click(h.p.locator('main article a[href*="organization.html"]').first()); await h.wait(1400); h.orgUrl = h.p.url(); await h.point(sec(h.p, 'تفاصيل الدعم')); await h.wait(1800); await h.point(sec(h.p, 'متطلبات الجهة')); } },
  { id: 'g3c', cap: 'الفرص المرصودة: مفتوحة، أو موسمية، أو مغلقة',
    say: 'وفي صفحة الفرص، يقرأ المَرصَد صفحاتِ المنح الرسمية آليًّا، ويصنّف كل فرصة: مفتوحةً الآن، أو موسمية، أو مغلقة. ولا يُعتمد أيُّ تغييرٍ قبل مراجعة الفريق.',
    act: async h => { await h.goto('opportunities.html'); const s = h.p.getByText('أين تقف فرص التمويل').first().locator('xpath=ancestor::section[1]'); await h.scrollTo(s); await h.point(s); } },

  { id: 'g4', card: ['ثالثًا', 'ملف التقديم', 'من الحالة إلى ملفٍ جاهز'], say: 'ثالثًا: تجهيزُ ملف التَّقْدِيم.' },
  { id: 'g4a', start: 'needs.html', cap: 'الحالات تصل من منصة قلبي تلقائيًا، دون أسماء',
    say: 'في صفحة الحالات والمشاريع، تصل الحالات من منصة قلبي تلقائيًّا، مع المبلغ المتبقّي لكل حالة، ومن دون أسماء المرضى.',
    act: async h => { const c = caseCard(h.p, 'DEMO-101'); await h.scrollTo(c); await h.point(c); } },
  { id: 'g4b', cap: 'جهات مقترحة لكل حالة',
    say: 'اضغط: جهاتٌ مقترحة، فيقترح المَرصَد الجهاتِ الأنسب لهذه الحالة، مع وسومٍ توضّح ملاءمة كل جهة، وطريقةَ التَّقْدِيم فيها.',
    act: async h => { await h.click(caseCard(h.p, 'DEMO-101').getByRole('button', { name: /جهات مقترحة/ })); await h.wait(1200); await h.point(h.p.locator('[role=dialog] li.match-row').first()); } },
  { id: 'g4c', cap: 'تنبيه قبل التجهيز إذا لم يعتمد الفريق الجهة',
    say: 'ثم اضغط: جَهِّزْ ملف التَّقْدِيم كاملًا. وإذا لم يعتمد الفريق الجهةَ بعد، ينبّهك المَرصَد قبل أن تُكمل.',
    act: async h => { await h.click(h.p.getByRole('link', { name: 'جهّز ملف التقديم كاملًا' }).first()); await h.wait(1500); await h.point(h.p.locator('main').getByText('لماذا الجهة غير متحقق منها').first().locator('xpath=..')); } },
  { id: 'g4d', cap: 'ملف التقديم في صفحة واحدة: راجع النواقص، ثم اطبع',
    say: 'يتجهّز الملف في صفحةٍ واحدة: خطابُ الطلب، والميزانية، وإجاباتُ الجمعية، والمرفقاتُ المطلوبة، وخطواتُ التَّقْدِيم. راجع النواقص، ثم اطبعه، أو احفظه بصيغة بي دي إف.',
    act: async h => { await h.click(btn(h.p, 'جهّز الملف رغم ذلك')); await h.wait(1500); for (const t of ['1. خطاب الطلب', '2. الميزانية', '4. المرفقات', '5. التقديم']) { const s = h.p.getByText(t).first(); if (await s.count()) { await h.scrollTo(s); await h.point(s); await h.wait(1000); } } } },

  { id: 'g5', card: ['رابعًا', 'رقم الطلب', 'دليل التقديم المعتمد'], say: 'رابعًا: تسجيلُ الطلب بعد التَّقْدِيم.' },
  { id: 'g5a', cap: 'بطاقة «حالة الطلب» في صفحة الجهة',
    say: 'بعد أن تُقَدِّم على منصة الجهة، ارجع إلى صفحة الجهة، وانتقل إلى بطاقة حالة الطلب. اختر الحالة: تمّ التَّقْدِيم، ثم اكتب اسمَ المسؤول، وتاريخَ التَّقْدِيم.',
    act: async h => { await h.p.goto(h.orgUrl); await h.p.waitForLoadState('networkidle').catch(() => {}); await h.wait(700); const s = h.p.locator('#application-status'); await h.scrollTo(s); await h.point(s); await h.wait(900); await h.select(s.locator('select').first(), 'تم التقديم'); await s.locator('input[name=owner]').fill(''); await h.type(s.locator('input[name=owner]'), 'منسق التمويل'); await h.date(s.locator('input[name=date]'), h.today); } },
  { id: 'g5b', cap: 'رقم الطلب من منصة الجهة: من رسالة التأكيد أو صفحة الطلب',
    say: 'ثم اكتب رقمَ الطلب من منصة الجهة، كما ورد في رسالة التأكيد، أو في صفحة الطلب. فإن كان التَّقْدِيم بخطاب، فاكتب: بالبريد. ثم اضغط: حفظُ حالة الطلب.',
    act: async h => { const s = h.p.locator('#application-status'); await s.locator('input[name=reference]').fill(''); await h.type(s.locator('input[name=reference]'), 'REQ-0001 (مثال)'); await h.wait(600); await h.click(s.getByRole('button', { name: 'حفظ حالة الطلب' })); } },
  { id: 'g5c', start: 'applications.html', cap: 'مسار الطلبات: كل طلب في مرحلته، برقمه',
    say: 'ويظهر الطلب بعدها في مسار الطلبات، مع مرحلته ورقمه، لتتابعه حتى صدور القرار.',
    act: async h => { await h.point(h.p.locator('main [class*=pipe], main article').first()); await h.wait(1500); await h.point(h.p.locator('main article').first()); } },

  { id: 'g6', card: ['خامسًا', 'مشروع من قائمة الانتظار', 'الجهات تدعم مشاريع، لا حالات'], say: 'خامسًا: إنشاءُ مشروعٍ من قائمة الانتظار.' },
  { id: 'g6a', start: 'needs.html', cap: 'زر «مشروع من قائمة الانتظار»',
    say: 'الجهات المانحة تدعم مشاريعَ لا حالات. لذلك اضغط: مشروعٌ من قائمة الانتظار، واختر نوع المشروع، والفئةَ إن وُجدت.',
    act: async h => { await h.click(btn(h.p, 'مشروع من قائمة الانتظار')); await h.wait(700); const d = h.p.locator('[role=dialog]'); await h.select(d.locator('select[name=type]'), 'القسطرة'); await h.select(d.locator('select[name=group]'), 'الأطفال'); } },
  { id: 'g6b', cap: 'العدد من قائمة الانتظار في نظام ERP، مع تاريخه',
    say: 'ثم اكتب عددَ الحالات كما هو في قائمة الانتظار في نظام إي آر بي، وتاريخَ أخذ هذا العدد. أما تكلفةُ الحالة فاختيارية، ولا تُكتب إلا بمصدرها وتاريخ التحقق منها.',
    act: async h => { const d = h.p.locator('[role=dialog]'); await h.type(d.locator('input[name=caseCount]'), '20'); await h.date(d.locator('input[name=countCheckedAt]'), h.today); await h.point(d.locator('input[name=countSource]')); await h.wait(1200); await h.point(d.locator('input[name=costPerCase]')); } },
  { id: 'g6c', cap: 'معاينة قبل الحفظ، ثم أكمل الوصف من «تعديل»',
    say: 'تظهر معاينةُ اسم المشروع قبل الحفظ. وبعد الإنشاء، أكمل وصفه ومدته من زر: تعديل، قبل استخدامه في أي طلب.',
    act: async h => { const d = h.p.locator('[role=dialog]'); await h.point(d.locator('.waiting-preview')); await h.wait(1500); await h.click(d.getByRole('button', { name: 'إنشاء المشروع' })); await h.wait(1600); await h.point(h.p.locator('main').getByText(/^أضيف «/).first()); } },

  { id: 'g7', card: ['سادسًا', 'المستندات', 'حقيبة التقديم'], say: 'سادسًا: المستندات.' },
  { id: 'g7a', start: 'requirements.html', cap: 'حقيبة التقديم: كل مستند بتاريخ إصداره وانتهائه',
    say: 'في صفحة المستندات تجد حقيبة التَّقْدِيم. سجّل كلَّ مستندٍ مع تاريخ إصداره وتاريخ انتهائه، ليصلك تنبيهٌ قبل انتهائه. والمطلوب تحديثه هذا الأسبوع: شهادة التسجيل، والقوائمُ المالية لعام ألفين وخمسةٍ وعشرين، والخطةُ التشغيلية والاستراتيجية.',
    act: async h => { await h.point(h.p.locator('main').getByText('حقيبة التقديم').first().locator('xpath=ancestor::section[1]')); } },

  { id: 'g8', card: ['سابعًا', 'تسجيل حالة جديدة', 'لوحة قلبي ← الحالات ← حالة جديدة ← نشر'],
    say: 'سابعًا: تسجيلُ حالةٍ جديدة. يكون ذلك في لوحة إدارة قلبي، من صفحة الحالات، ثم زر: حالةٌ جديدة. اكتب العنوان دون اسم المريض، ثم الملخّص، والتفاصيل، والنوع، والفئة، والمبلغَ المطلوب. ثم انشرها بعد تأكيد مراجعة التقارير الطبية؛ فالنشرُ يُظهرها للمتبرعين، وبعده تصل إلى المَرصَد خلال ربع ساعةٍ تقريبًا. ويحتاج ذلك صلاحيةَ مسؤول الحالات، ولهذه الصلاحية زرُّ: إدارةُ الحالات، في قائمة المَرصَد، ينقلك إلى اللوحة مباشرة.' },
  { id: 'g9', card: ['', 'مرصد قلبي', 'للمساعدة: م. عبدالرحمن'],
    say: 'وعند أي مشكلة، أرسل صورةَ الشاشة ووصفًا قصيرًا إلى المهندس عبدالرحمن. نتمنّى لكم تجربةً موفّقة.' },
];
