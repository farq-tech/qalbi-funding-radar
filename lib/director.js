'use strict';
/** Verified funders first (a team member approved them), then by fit score. */
const verifiedFirst = (a, b) => (b.verification?.verified === true) - (a.verification?.verified === true) || (b.fit?.score || 0) - (a.fit?.score || 0);
// «لوحة المدير التنفيذي»: four questions a director asks, answered from recorded data only.
//   road      the way to the first grant, worked backwards: which step we are on, and what to do today
//   warnings  the early signs that the effort is failing (a pre-mortem): each with why it matters and where to act
//   unknowns  what we do not know yet and should (the gaps), each counted and linked
//   week      the few actions that bring most of the result this week (80/20)
//   reality   where funders actually stand: open to apply, or reached only through a relationship
// Nothing is estimated: a step is done only when the records show it.

const { evaluateEligibility } = require('./funders');

const clean = v => String(v ?? '').trim();
const isDay = v => /^20\d{2}-\d{2}-\d{2}$/.test(clean(v));
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const SENT = ['sent', 'review'];
const TOP = 10;
const SILENT_DAYS = 60;
const QUIET_DAYS = 7;
const FRESH_DAYS = 14;

function teamActivity(activity = []) {
  return activity.filter(a => a && a.type !== 'backup' && !clean(a.action).startsWith('qalbi-') && isDay(clean(a.at).slice(0, 10)));
}

/**
 * @param {object} p
 * @param {object[]} p.funders  { id, name, fit, standing, study, registration }
 * @param {object[]} p.apps     focus.collectApplications()
 * @param {object} p.profile    withProfileDefaults()
 * @param {object[]} p.alerts   focus.documentAlerts()
 * @param {object[]} p.monitored monitor.getOpportunities()
 * @param {object[]} p.cases    active Qalbi cases
 * @param {object[]} p.activity db.activity
 * @param {string} p.today
 */
function directorView({ funders = [], apps = [], profile = {}, documents = [], alerts = [], monitored = [], cases = [], activity = [], today, context = {} }) {
  // ---- road: the first grant, worked backwards
  const core = evaluateEligibility(['licence', 'audited', 'bank'], profile, { ...context, today });
  const coreReady = core.filter(c => c.status === 'جاهز').length;
  const answers = (profile.answers || []).filter(a => a.text);
  const approved = answers.filter(a => a.status === 'معتمد').length;
  const expired = alerts.filter(a => a.daysLeft < 0);
  const ranked = funders.filter(f => f.fit && ['high', 'medium'].includes(f.fit.level)).sort(verifiedFirst);
  const top = ranked.slice(0, TOP);
  const registered = top.filter(f => ['شريك معتمد', 'قيد القبول'].includes(f.registration)).length;
  const prepared = apps.filter(a => a.stage !== 'rejected').length;
  const sent = apps.filter(a => [...SENT, 'accepted', 'rejected'].includes(a.stage)).length;
  const answered = apps.filter(a => ['accepted', 'rejected'].includes(a.stage)).length;
  const received = apps.reduce((s, a) => s + (a.received || 0), 0);
  const road = [
    { key: 'profile', label: 'ملف جاهزية قلبي مكتمل', done: coreReady === core.length, detail: `${coreReady} من ${core.length} شروط أساسية · ${approved} إجابة معتمدة من ${answers.length}`, href: '/needs.html#qalbi-profile', action: 'سجّل الترخيص وسنة آخر قوائم مدققة والحساب البنكي، واعتمد الإجابات' },
    { key: 'documents', label: 'الوثائق مسجلة وسارية', done: documents.length > 0 && !expired.length, detail: documents.length ? (expired.length ? `${expired.length} وثيقة منتهية` : `${documents.length} وثيقة مسجلة، لا منتهية`) : 'لا وثائق مسجلة', href: '/requirements.html', action: expired.length ? 'جدّد الوثائق المنتهية' : 'ارفع الوثائق الأساسية' },
    { key: 'registration', label: `التسجيل لدى أعلى ${TOP} جهات ملاءمة`, done: top.length > 0 && registered === top.length, detail: top.length ? `${registered} من ${top.length} مسجلون أو قيد القبول` : 'لا جهات محسومة الملاءمة بعد', href: '/organizations.html', action: 'سجّل الجمعية في بوابات الجهات الأعلى ملاءمة' },
    { key: 'prepared', label: '3 طلبات مجهزة على الأقل', done: prepared >= 3, detail: `${prepared} طلب في المسار`, href: '/needs.html#qalbi-cases', action: 'جهّز ملف التقديم كاملًا لثلاث حالات' },
    { key: 'sent', label: 'أول طلب مُرسل', done: sent >= 1, detail: `${sent} طلب أُرسل`, href: '/applications.html', action: 'أرسل أول طلب جاهز وسجّل تاريخه' },
    { key: 'answered', label: 'أول رد من جهة', done: answered >= 1, detail: `${answered} رد`, href: '/applications.html', action: 'تابع الطلبات المرسلة بالهاتف أو البريد' },
    { key: 'received', label: 'أول منحة مستلمة', done: received > 0, detail: received ? `${received.toLocaleString('en-US')} ريال مستلمة` : 'لم تُستلم منحة بعد', href: '/gifts.html', action: 'سجّل المبلغ المستلم وخصّصه للحالة' },
  ];
  const current = road.findIndex(s => !s.done);

  // ---- warnings: early signs of failure
  const warnings = [];
  const add = (level, title, why, href) => warnings.push({ level, title, why, href });
  if (coreReady < core.length) add('high', 'ملف الجاهزية غير مكتمل', 'كل الفرص ستقول «ينقصنا» حتى يُستكمل، ولن يظهر حكم «جاهزون» على أي فرصة.', '/needs.html#qalbi-profile');
  const waiting = apps.filter(a => SENT.includes(a.stage));
  const silent = waiting.filter(a => isDay(a.date) && days(a.date, today) > SILENT_DAYS);
  if (silent.length) add('high', `${silent.length} طلب بلا رد منذ أكثر من ${SILENT_DAYS} يومًا`, 'الجهة قد تحتاج تواصلًا مباشرًا؛ كثير من الجهات تعمل بالعلاقة لا بالطلب وحده.', '/applications.html');
  const overdue = apps.filter(a => a.nextFollowup && a.nextFollowup < today && !['accepted', 'rejected'].includes(a.stage));
  if (overdue.length) add('high', `${overdue.length} متابعة متأخرة`, 'الطلب الذي لا يُتابَع يُنسى.', '/applications.html');
  if (expired.length) add('high', `${expired.length} وثيقة منتهية`, 'الجهات ترفض الملف بوثيقة منتهية.', '/requirements.html');
  const unpriced = waiting.filter(a => !a.requested).length;
  if (unpriced) add('medium', `${unpriced} طلب بلا مبلغ مسجل`, 'لا يظهر في «في المسار» بتقرير المجلس، فيبدو المسار أصغر من حقيقته.', '/applications.html');
  const rejectedNoReason = apps.filter(a => a.stage === 'rejected' && !a.reason).length;
  if (rejectedNoReason) add('medium', `${rejectedNoReason} رفض بلا سبب مسجل`, 'سبب الرفض هو ما يحسّن الطلب التالي.', '/applications.html');
  const team = teamActivity(activity);
  const last = team.length ? clean(team[0].at).slice(0, 10) : '';
  if (!last || days(last, today) > QUIET_DAYS) add('high', last ? `لا نشاط للفريق منذ ${days(last, today)} يومًا` : 'لا نشاط مسجل للفريق', 'المرصد يجد الفرص، لكن لا شيء يحدث ما لم يعمل عليه أحد يوميًا.', '/index.html');
  const fresh = monitored.filter(o => isDay(clean(o.firstSeen).slice(0, 10)) && days(clean(o.firstSeen).slice(0, 10), today) <= FRESH_DAYS).length;
  if (!fresh) add('medium', `لا فرصة جديدة رُصدت خلال ${FRESH_DAYS} يومًا`, 'الاعتماد على الرصد وحده لا يكفي؛ أضف ما يعرفه الفريق من علاقاته.', '/opportunities.html');
  const stuck = funders.filter(f => f.monitor?.status === 'monitored' && (f.monitor.failures || 0) >= 3 && ['high', 'medium'].includes(f.fit?.level));
  if (stuck.length) add('medium', `الرصد الآلي متوقف لـ${stuck.length === 1 ? stuck[0].name : `${stuck.length} جهات مناسبة`}`, 'مواقعها ترفض الفحص الآلي؛ فرصها لن تظهر إلا إذا فتحها أحد يدويًا.', stuck.length === 1 ? `/organization.html?id=${stuck[0].id}` : '/opportunities.html#monitor-sources');
  const urgentNoApp = cases.filter(c => c.qalbi?.urgent).length;
  if (urgentNoApp && !prepared) add('medium', `${urgentNoApp} حالة عاجلة ولا طلب في المسار`, 'الحالات العاجلة أقوى ما يُقدَّم للجهات التي تموّل العلاج.', '/needs.html#qalbi-cases');
  warnings.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1));

  // ---- unknowns: what we should know and do not
  const health = funders.filter(f => f.study && (f.study.treatment === 'yes' || f.study.health === 'yes'));
  const unknowns = [
    { label: 'جهات تدعم الصحة لا نعرف هل نحن مسجلون لديها', count: health.filter(f => !f.registration || f.registration === 'غير معروف').length, of: health.length, href: '/organizations.html' },
    { label: 'جهات ملاءمتها لم تُحسم بعد', count: funders.filter(f => f.fit?.level === 'unknown').length, of: funders.length, href: '/organizations.html' },
    { label: 'جهات تموّل العلاج بلا قناة تواصل معروفة', count: funders.filter(f => f.study?.treatment === 'yes' && f.standing?.key === 'nosite').length, of: funders.filter(f => f.study?.treatment === 'yes').length, href: '/organizations.html' },
    { label: 'إجابات في بنك الإجابات غير معتمدة', count: answers.length - approved, of: answers.length, href: '/needs.html#qalbi-profile' },
  ].filter(u => u.count > 0);

  // ---- reality: open doors versus relationships
  // Counts include verified funders only (a named team member approved them); unverified ones are counted apart.
  const verifiedFunders = funders.filter(f => f.verification?.verified === true);
  const by = k => verifiedFunders.filter(f => f.standing?.key === k).length;
  const treatment = funders.filter(f => f.study?.treatment === 'yes');
  const reality = {
    funders: funders.length, studied: funders.filter(f => f.study).length, health: health.length, treatment: treatment.length,
    apply: by('apply'), closed: by('closed'), contact: by('contact'), nosite: by('nosite'),
    treatmentApply: treatment.filter(f => f.standing?.key === 'apply' && f.verification?.verified === true).length,
    unverified: funders.length - verifiedFunders.length, unverifiedApply: funders.filter(f => f.standing?.key === 'apply' && f.verification?.verified !== true).length,
  };

  // ---- week: the few actions worth most
  const appliedTo = new Set(apps.map(a => clean(a.funder)));
  const week = [];
  if (current >= 0) week.push({ text: road[current].action, why: `الخطوة الحالية في الطريق إلى أول منحة: ${road[current].label}`, href: road[current].href });
  for (const w of warnings.filter(x => x.level === 'high' && x.href !== road[current]?.href).slice(0, 2)) week.push({ text: w.title, why: w.why, href: w.href });
  const doors = funders.filter(f => f.study?.treatment === 'yes' && f.standing?.key === 'apply' && !f.scope?.excludesRiyadh && !f.fit?.conflict && !appliedTo.has(clean(f.name))).sort(verifiedFirst);
  for (const f of doors.slice(0, 5 - week.length)) week.push({ text: `قدّم إلى ${f.name}${f.verification?.verified ? '' : ' (غير متحقق)'}`, why: f.verification?.verified ? 'تموّل العلاج وبابها مفتوح الآن، ولم نتقدم لها' : 'الموقع الرسمي يقول إن بابها مفتوح، ولم يعتمد ذلك أحد من الفريق بعد: راجع المصدر أولًا', href: `/organization.html?id=${f.id}` });
  const relation = funders.filter(f => f.study?.treatment === 'yes' && f.standing?.key === 'contact' && !appliedTo.has(clean(f.name))).sort(verifiedFirst);
  for (const f of relation.slice(0, 5 - week.length)) week.push({ text: `اتصل بـ${f.name}${f.verification?.verified ? '' : ' (غير متحقق)'}`, why: f.verification?.verified ? 'تموّل العلاج ولا تعلن طريقة تقديم: الطريق علاقة مباشرة' : 'موقعها يقول إنها تموّل العلاج، ولم يعتمد ذلك أحد من الفريق بعد', href: `/organization.html?id=${f.id}` });

  return {
    generatedOn: today,
    road, current, roadDone: road.filter(s => s.done).length,
    warnings, unknowns, reality, week,
    lastTeamActivity: last,
    basis: 'من سجلات المرصد فقط: ملف الجاهزية والوثائق ومسار الطلبات ودراسة مواقع الجهات والرصد. لا تقدير ولا افتراض.',
  };
}

module.exports = { directorView, teamActivity };
