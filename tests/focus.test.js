'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const focus = require('../lib/focus');

const TODAY = '2026-12-09';
const study = over => ({ treatment: 'yes', health: 'yes', supportsCharities: 'yes', channel: 'portal', applicationUrl: 'https://a.example/apply', cycle: 'دورتان في السنة', deadline: 'غير معلن', fundsWhat: 'علاج المرضى', officialName: 'مؤسسة ألفا', ...over });

test('fit: treatment + open + documents ready is high; health "no" is low; nothing recorded is unknown', () => {
  const high = focus.fitOf({ study: study(), standing: { key: 'apply' }, kit: { kinds: ['bylaws'], missing: [], complete: true } });
  assert.equal(high.level, 'high');
  assert.deepEqual(high.reasons.slice(0, 3), ['تموّل العلاج', 'تدعم الجمعيات', 'بابها مفتوح']);
  assert.equal(focus.fitOf({ study: study({ treatment: 'no', health: 'no' }), standing: { key: 'apply' } }).level, 'low');
  assert.equal(focus.fitOf({ study: null, standing: { key: 'nosite' } }).level, 'unknown');
  assert.equal(focus.fitOf({ study: study({ treatment: 'unclear', health: 'unclear', supportsCharities: 'unclear' }), standing: { key: 'apply' } }).level, 'unknown', 'a site that says nothing is undecided, not weak');
});

test('pipeline groups every application by stage; review is its own column', () => {
  const db = { applications: { 1: { status: 'قيد المراجعة', date: '2026-11-01', requestedAmount: 50000 }, 2: { status: 'مقبول', date: '2026-12-01', decisionDate: '2026-12-05', approvedAmount: 40000, receivedAmount: 10000 } }, manualOpportunities: [{ id: 'm', title: 'منحة', sourceName: 'جهة م', status: 'قيد التجهيز' }] };
  const apps = focus.collectApplications({ donors: [{ id: 1, 'الجهة': 'ألفا' }, { id: 2, 'الجهة': 'بيتا' }], db });
  const p = focus.pipeline(apps);
  assert.deepEqual(p.columns.map(c => c.items.length), [1, 0, 1, 1, 0]);
  assert.equal(p.totals.requested, 50000);
});

test('today steps: money first, then deadlines, follow-ups, preparation, open funders with missing documents; at most five', () => {
  const apps = focus.collectApplications({ donors: [{ id: 1, 'الجهة': 'ألفا' }, { id: 2, 'الجهة': 'بيتا' }], db: { applications: { 1: { status: 'قيد المراجعة', date: '2026-11-01' }, 2: { status: 'مقبول', date: '2026-11-20', approvedAmount: 40000, receivedAmount: 0 } } } });
  const funders = [
    { id: 3, name: 'الجفالي', study: study(), standing: { key: 'apply' }, fit: { level: 'high', score: 80, reasons: [] }, missingLabels: ['خطاب الطلب'], kitKnown: true },
    { id: 4, name: 'جاما', study: study(), standing: { key: 'apply' }, fit: { level: 'high', score: 70, reasons: [] }, missingLabels: [], kitKnown: true },
  ];
  const events = [{ kind: 'إغلاق التقديم', title: 'دلتا', date: '2026-12-19', daysLeft: 10, href: '/x' }];
  const steps = focus.todaySteps({ apps, funders, events, alerts: [], matches: [], today: TODAY });
  assert.deepEqual(steps.map(s => s.kind), ['money', 'deadline', 'follow', 'apply', 'apply']);
  assert.match(steps[3].title, /الجفالي: بابها مفتوح/);
  assert.match(steps[3].why, /ينقصك خطاب الطلب/);
  assert.equal(steps[3].action, 'جهّز خطاب الطلب');
  assert.equal(steps[4].action, 'قدّم الآن');
});

test('case matches and letter: treatment funders first, no patient identity, amounts from Qalbi', () => {
  const c = { id: 'n1', name: 'اسم المريض الحقيقي', qalbi: { code: 'C-7', title: 'اسم المريض الحقيقي', categoryLabel: 'عمليات القلب للأطفال', goal: 90000, raised: 30000, remaining: 60000, urgent: true, url: 'https://qalbi.example/c/7', state: 'active' } };
  const funders = [
    { id: 1, name: 'صحية', study: study({ treatment: 'no' }), standing: { key: 'apply' }, fit: { score: 50, level: 'medium' } },
    { id: 2, name: 'علاج', study: study(), standing: { key: 'contact' }, fit: { score: 70, level: 'high' } },
    { id: 3, name: 'بيئة', study: study({ treatment: 'no', health: 'no' }), standing: { key: 'apply' }, fit: { score: 20, level: 'low' } },
  ];
  const [m] = focus.caseMatches({ cases: [c], funders });
  assert.deepEqual(m.funders.map(f => f.name), ['علاج', 'صحية']);
  const letter = focus.caseLetter({ c, funder: funders[1], documents: [{ status: 'جاهز', displayName: 'شهادة التسجيل', expiresAt: '2027-05-01' }], today: TODAY });
  assert.ok(!letter.includes('اسم المريض الحقيقي'), 'the letter never names the patient');
  assert.match(letter, /نتقدم إليكم بطلب دعم بمبلغ 60,000 ريال/);
  assert.match(letter, /برقم \(1119\)/);
  assert.match(letter, /C-7/);
  assert.match(letter, /شهادة التسجيل/);
});

test('seasons: only a yearly rule without a named year becomes months', () => {
  assert.deepEqual(focus.seasonMonths('«موعد فتح بوابة المنح في شهر يوليو و أغسطس من كل عام»'), [7, 8]);
  assert.deepEqual(focus.seasonMonths('سنوي: يفتح استقبال الطلبات 1 سبتمبر وآخر يوم 31 أكتوبر من كل عام'), [9, 10]);
  assert.deepEqual(focus.seasonMonths('فترات سنوية: الفترة الأولى (الأحد 04/01/2026م) يناير 2026'), []);
  assert.deepEqual(focus.seasonMonths('تستقبل في مارس'), []);
  assert.equal(focus.nextMonthStart([7, 8], '2026-12-09'), '2027-07-01');
});

test('document alerts, calendar and the monthly line come only from recorded dates and amounts', () => {
  const alerts = focus.documentAlerts({ documents: [{ id: 'd1', category: 'الحوكمة', displayName: 'شهادة الحوكمة', status: 'جاهز', expiresAt: '2026-12-29' }, { id: 'd2', category: 'لائحة', status: 'جاهز', expiresAt: '2027-09-01' }], kitKinds: [{ category: 'الحوكمة', count: 12 }], today: TODAY });
  assert.deepEqual(alerts.map(a => [a.name, a.daysLeft, a.askedBy]), [['شهادة الحوكمة', 20, 12]]);
  const cal = focus.calendar({ donors: [{ id: 1, 'الجهة': 'ألفا', 'الموعد النهائي': '2027-01-05' }, { id: 2, 'الجهة': 'قديمة', 'الموعد النهائي': '2026-01-05' }], db: { tasks: [{ id: 't', title: 'طلب تصريح حملة رمضان', dueDate: '2027-01-10', status: 'مفتوحة' }] }, funders: [{ id: 1, name: 'ألفا', study: study(), fit: { level: 'high' } }, { id: 2, name: 'بلا دورة', study: study({ cycle: 'غير معلن' }), fit: { level: 'high' } }], alerts, today: TODAY });
  assert.deepEqual(cal.events.filter(e => e.kind !== 'نافذة متوقعة، لم تُعلن').map(e => e.kind), ['انتهاء وثيقة', 'إغلاق التقديم', 'مهمة']);
  assert.deepEqual(cal.cycles.map(c => c.name), ['ألفا']);
  const apps = [{ status: 'تم التقديم', date: '2026-12-02' }, { status: 'مقبول', date: '2026-11-10', decisionDate: '2026-12-03', received: 20000 }, { status: 'تم التقديم', date: '2026-11-01' }].map(a => ({ decisionDate: '', ...a }));
  const line = focus.monthlyLine({ apps, gifts: [{ status: 'مستلم', amount: 5000, receivedAt: '2026-12-04', needId: 'n1' }], needs: [{ id: 'n1', qalbi: { code: 'C' } }], today: TODAY });
  assert.equal(line.text, 'في ديسمبر: قدّمنا على جهة واحدة، قُبل طلب واحد، واستلمنا 25,000 ريال لعلاج حالة واحدة.');
  assert.equal(focus.monthlyLine({ apps: [], today: TODAY }).empty, true);
});

test('fit: a team decision settles the level and keeps the evidence level beside it; the queue lists only undecided', () => {
  const decided = focus.fitOf({ study: null, standing: {}, review: { level: 'medium', by: 'سارة', at: '2026-12-10' } });
  assert.equal(decided.level, 'medium'); assert.equal(decided.evidenceLevel, 'unknown'); assert.match(decided.label, /قرار الفريق/);
  assert.equal(focus.fitOf({ study: null, standing: {}, review: { level: 'none' } }).level, 'low');
  assert.equal(focus.fitOf({ study: null, standing: {}, review: { level: 'bogus' } }).level, 'unknown', 'an unknown decision is ignored');
  const q = focus.reviewQueue([
    { id: 1, name: 'ب', fit: { level: 'unknown' }, tags: {} },
    { id: 2, name: 'أ', fit: { level: 'unknown' }, tags: { health: true }, study: { officialSite: 'https://a.example/' } },
    { id: 3, name: 'ج', fit: { level: 'high' } },
  ]);
  assert.equal(q.total, 2); assert.deepEqual(q.items.map(i => i.id), [2, 1]);
});

test('review item 17: board report for a past month, money by the day it arrived, recorded grants never vanish', () => {
  const db = { opportunityApplications: {
    aaaaaaaaaaaaaaaaaaaa: { status: 'مقبول', date: '2026-09-10', decisionDate: '2026-10-05', receivedAmount: '40000', receivedOn: '2026-11-20', requestedAmount: '50000', title: 'منحة رصدها المرصد سابقًا', funderName: 'جهة مانحة (وهمية)' },
    bbbbbbbbbbbbbbbbbbbb: { status: 'قيد المراجعة', date: '2026-10-15', requestedAmount: '30000' },
  } };
  // The opportunity is no longer published: the application is still counted, with its stored title.
  const apps = focus.collectApplications({ db, monitored: [] });
  assert.equal(apps.length, 2);
  assert.equal(apps.find(a => a.id === 'aaaaaaaaaaaaaaaaaaaa').title, 'منحة رصدها المرصد سابقًا');
  // Money counts in November (when it arrived), not October (when it was accepted).
  assert.equal(focus.monthlyLine({ apps, today: '2026-10-31' }).received, 0);
  assert.equal(focus.monthlyLine({ apps, today: '2026-11-30' }).received, 40000);
  // October's cover is as of 31 October: nothing received yet; both applications were waiting then.
  const october = focus.boardReport({ apps, month: '2026-10', today: '2026-12-13' });
  assert.equal(october.cover.asOf, '2026-10-31');
  assert.equal(october.cover.received.amount, 0);
  assert.equal(october.cover.pipeline.count, 1);
  assert.equal(october.cover.pipeline.amount, 30000);
  const september = focus.boardReport({ apps, month: '2026-09', today: '2026-12-13' });
  assert.equal(september.cover.asOf, '2026-09-30');
  assert.equal(september.cover.pipeline.count, 1);
  assert.equal(september.cover.pipeline.amount, 50000);
  const november = focus.boardReport({ apps, month: '2026-11', today: '2026-12-13' });
  assert.equal(november.cover.received.amount, 40000);
});

test('review item 44: «يحتاج تدخلك» lists only what a person must fix, and is empty when all is well', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const calm = focus.attention({ sources: [{ name: 'أ', consecutiveFailures: 0 }], changes: [{ status: 'معتمد' }], qalbi: { on: true, lastPullOkAt: '2026-12-13T11:50:00Z' }, prepared: [{ title: 'ب', deadline: '2026-12-15', owner: 'نورة' }], today: '2026-12-13', now });
  assert.deepEqual(calm, []);
  const busy = focus.attention({
    sources: [{ name: 'مصدر أولوية (وهمي)', priority: true, consecutiveFailures: 4 }, { name: 'يدوي', manualOnly: true, consecutiveFailures: 9 }],
    changes: [{ status: 'تحتاج تحقق', detectedAt: '2026-12-10T08:00:00Z' }, { status: 'تحتاج تحقق', detectedAt: '2026-12-12T08:00:00Z' }],
    qalbi: { on: true, lastPullOkAt: '2026-12-13T04:00:00Z' },
    prepared: [{ title: 'فرصة (وهمية)', deadline: '2026-12-18', owner: '' }, { title: 'بعيدة', deadline: '2027-01-30', owner: '' }],
    today: '2026-12-13', now,
  });
  assert.deepEqual(busy.map(i => i.kind), ['sources', 'changes', 'qalbi', 'owner']);
  assert.equal(busy[0].title, 'مصدر رصد متوقف');
  assert.equal(busy[0].tone, 'red');
  assert.equal(busy[1].title, 'تغييران في صفحات الجهات بانتظار المراجعة');
  assert.match(busy[1].why, /2026-12-10/);
  assert.equal(busy[2].title, 'آخر سحب ناجح من قلبي قبل 8 ساعات');
  assert.equal(busy[2].tone, 'red');
  assert.equal(busy[3].count, 1);
  // The link off: no Qalbi item at all.
  assert.equal(focus.attention({ qalbi: { on: false }, today: '2026-12-13', now }).length, 0);
});

test('a document reminder counts days and funders in correct Arabic', () => {
  const say = (daysLeft, askedBy) => focus.documentReminder({ name: 'الترخيص', daysLeft, askedBy });
  assert.deepEqual([0, 1, 2, 7, 14, 30].map(n => say(n).title), ['تنتهي اليوم: الترخيص', 'تنتهي بعد يوم: الترخيص', 'تنتهي بعد يومين: الترخيص', 'تنتهي بعد 7 أيام: الترخيص', 'تنتهي بعد 14 يومًا: الترخيص', 'تنتهي بعد 30 يومًا: الترخيص']);
  assert.deepEqual([1, 2, 5, 12].map(n => say(7, n).body.split(' عند')[0]), ['تطلبها جهة واحدة', 'تطلبها جهتان', 'تطلبها 5 جهات', 'تطلبها 12 جهة']);
  assert.ok(say(7, 0).body.startsWith('جدّدها'));
});

test('an overdue task (a permit to renew) is a step today, not a «non-urgent» follow-up', () => {
  const tasks = [
    { id: 't1', title: 'تجديد تصريح التبرع', dueDate: '2026-12-14', status: 'جديدة' },
    { id: 't2', title: 'مهمة منجزة', dueDate: '2026-12-01', status: 'مكتملة' },
    { id: 't3', title: 'مهمة قادمة', dueDate: '2027-01-30', status: 'جديدة' },
  ];
  const steps = focus.todaySteps({ tasks, today: '2026-12-24' });
  assert.deepEqual(steps.map(s => s.title), ['تجديد تصريح التبرع']);
  assert.equal(steps[0].kind, 'task');
  assert.match(steps[0].why, /متأخرة 10 أيام · بلا مسؤول/);
});

test('shortlist: best fit first, without conflicts, out-of-region funders or ones we already applied to', () => {
  const f = (id, score, extra = {}) => ({ id, name: `جهة ${id}`, fit: { level: 'medium', score, reasons: ['تدعم الصحة'], label: 'ملاءمة متوسطة' }, standing: { key: 'apply', label: 'يمكن التقديم الآن' }, ...extra });
  const list = focus.shortlist([f(1, 30), f(2, 50), f(3, 90, { scope: { excludesRiyadh: true } }), f(4, 80, { fit: { level: 'low', score: 80 } }), f(5, 60)], [{ funder: 'جهة 5' }]);
  assert.deepEqual(list.map(x => x.id), [2, 1]);
  assert.equal(list[0].why, 'تدعم الصحة');
});

test('renewal alerts: 60 days ahead, the donation permits included, and each becomes a step today', () => {
  const documents = [{ id: 'd1', category: 'licence', displayName: 'شهادة التسجيل', expiresAt: '2027-02-15' }, { id: 'd2', category: 'audit', expiresAt: '2027-06-01' }];
  const permits = [{ id: 'qalbi-permit-main', name: 'المركز الوطني · تصريح التبرعات الإلكتروني qalbi.sa', permitExpiryDate: '2026-06-30' }];
  const alerts = focus.documentAlerts({ documents, permits, today: '2026-12-24' });
  assert.deepEqual(alerts.map(a => [a.name, a.daysLeft]), [['تصريح التبرعات الإلكتروني qalbi.sa', -177], ['شهادة التسجيل', 53]]);
  const steps = focus.todaySteps({ alerts, today: '2026-12-24' });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].action, 'ابدأ التجديد');
  assert.match(focus.documentReminder(alerts[0]).body, /المركز الوطني/);
});
