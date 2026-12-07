'use strict';
// Submission package: everything the association's authorised representative
// needs to submit an application by hand. Built only from recorded data; the
// system never sends anything. Missing information is listed, never filled in.
const { urlHost, canonicalUrl } = require('./core');

// Portals known to require the authorised representative's national login (Nafath / NCNP SSO).
const LOGIN_PORTAL_HOSTS = ['services.asf.gov.sa', 'asf.gov.sa', 'es.ncnp.gov.sa', 'ncnp.gov.sa', 'iam.gov.sa', 'nafath.sa'];
const LOGIN_CUES = /(?:نفاذ|النفاذ الوطني|تسجيل\s+(?:ال)?دخول|مفوض|المفوض|لوحة المفوض|حساب الجمعية|منصة|بوابة)/;
const EMAIL_CUES = /(?:البريد|بريد إلكتروني|إيميل|ايميل)/;

const CHANNEL_LABELS = {
  email: 'بريد إلكتروني',
  'portal-login': 'بوابة تتطلب دخول المفوض (النفاذ الوطني)',
  'web-form': 'رابط تقديم إلكتروني (يتحقق الفريق هل يتطلب دخولًا)',
  unknown: 'قناة التقديم غير موثقة',
};

/** Classifies how an opportunity is submitted from its recorded link and method text. */
function classifyChannel({ applicationUrl = '', applicationMethod = '', channelText = '' } = {}) {
  const url = String(applicationUrl || '').trim();
  const text = `${applicationMethod || ''} ${channelText || ''}`;
  const email = /^mailto:/i.test(url) ? url.slice(7).split('?')[0] : (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [])[0] || '';
  if (/^mailto:/i.test(url) || (email && EMAIL_CUES.test(text) && !url)) return { channel: 'email', label: CHANNEL_LABELS.email, target: email, basis: url ? 'رابط بريد مسجل' : 'البريد مذكور في آلية التقديم' };
  if (url) {
    const host = urlHost(url);
    if (LOGIN_PORTAL_HOSTS.some(item => host === item || host.endsWith(`.${item}`)) || /(?:نفاذ|مفوض)/.test(text)) return { channel: 'portal-login', label: CHANNEL_LABELS['portal-login'], target: url, basis: 'نطاق البوابة أو نص الآلية يشير إلى دخول المفوض' };
    return { channel: 'web-form', label: CHANNEL_LABELS['web-form'], target: url, basis: LOGIN_CUES.test(text) ? 'رابط مسجل؛ نص الآلية يذكر بوابة أو دخولًا' : 'رابط مسجل' };
  }
  if (LOGIN_CUES.test(text)) return { channel: 'portal-login', label: CHANNEL_LABELS['portal-login'], target: '', basis: 'نص الآلية يشير إلى بوابة دون رابط مسجل' };
  return { channel: 'unknown', label: CHANNEL_LABELS.unknown, target: '', basis: 'لا رابط ولا وسيلة تقديم مسجلة' };
}

const NEED_FIELDS = [
  ['projectSummary', 'ملخص المشروع'],
  ['targetBeneficiaries', 'الفئة المستفيدة'],
  ['expectedImpact', 'الأثر المتوقع'],
  ['duration', 'مدة التنفيذ'],
  ['budgetBreakdown', 'تفصيل الميزانية'],
  ['serviceProvider', 'مقدم الخدمة أو جهة التنفيذ'],
  ['projectOwner', 'مسؤول المشروع'],
];

function formatAmount(value, unit) { return `${Number(value).toLocaleString('en-US')} ${unit || 'ريال سعودي'}`; }

/**
 * @param {object} p
 * @param {object} p.opportunity { title, sourceName, applicationUrl, applicationMethod, channelText, opportunityUrl, deadline }
 * @param {object} p.readiness   result of computeReadiness()
 * @param {object|null} p.need   linked need record
 */
function buildSubmissionPackage({ opportunity, readiness, need }) {
  const channel = classifyChannel(opportunity);
  const blockers = [];
  const window = readiness?.window;
  if (window?.state === 'closed-by-deadline') blockers.push('انقضى الموعد النهائي.');
  else if (window?.state !== 'team-verified') blockers.push('نافذة التقديم غير متحقق منها من الفريق خلال آخر ٧ أيام.');
  if (channel.channel === 'unknown') blockers.push('قناة التقديم غير موثقة؛ سجّل رابط التقديم أو البريد من الإعلان الرسمي.');
  if (!need) blockers.push('لا يوجد مشروع مرتبط بالفرصة.');

  const fields = [];
  const missingFields = [];
  if (need) {
    fields.push({ key: 'projectName', label: 'اسم المشروع', value: need.name });
    for (const [key, label] of NEED_FIELDS) {
      const value = String(need[key] || '').trim();
      if (value) fields.push({ key, label, value }); else missingFields.push(label);
    }
    const evidence = readiness?.need;
    if (evidence?.requiredAmount !== null && evidence?.requiredAmount !== undefined) fields.push({ key: 'requiredAmount', label: 'المبلغ المطلوب (موثق)', value: formatAmount(evidence.requiredAmount, need.unit), source: `${evidence.requiredAmountSource} · ${evidence.requiredAmountCheckedAt}` });
    else missingFields.push('المبلغ المطلوب الموثق بمصدر وتاريخ');
  }

  const attachments = [];
  const missingAttachments = [];
  for (const row of readiness?.requirements || []) {
    const usable = row.matchedDocuments.filter(doc => doc.ok);
    if (usable.length) for (const doc of usable) attachments.push({ requirement: row.requirement, displayName: doc.displayName, periodLabel: doc.periodLabel, url: doc.url, expiresAt: doc.expiresAt, warning: doc.daysLeft !== null && doc.daysLeft <= 30 ? `تنتهي خلال ${doc.daysLeft} يومًا` : '' });
    else missingAttachments.push({ requirement: row.requirement, status: row.status });
  }
  const seen = new Set();
  const uniqueAttachments = attachments.filter(item => { const key = canonicalUrl(item.url) || item.displayName; if (seen.has(key)) return false; seen.add(key); return true; });

  let emailDraft = null;
  if (channel.channel === 'email') {
    const subject = `طلب دعم: ${need?.name || opportunity.title || ''} — جمعية قلبي`.trim();
    const lines = [
      'السلام عليكم ورحمة الله وبركاته،',
      '',
      `تتقدم جمعية قلبي بطلب الدعم في «${opportunity.title || 'الفرصة المعلنة'}».`,
      ...fields.map(field => `${field.label}: ${field.value}`),
      ...(missingFields.length ? ['', `[يُستكمل قبل الإرسال: ${missingFields.join('، ')}]`] : []),
      '',
      'المرفقات:',
      ...(uniqueAttachments.length ? uniqueAttachments.map(item => `- ${item.displayName}${item.periodLabel ? ` (${item.periodLabel})` : ''}`) : ['- [لا توجد وثائق مطابقة جاهزة]']),
      '',
      '[اسم ممثل الجمعية المفوض وصفته ووسيلة التواصل]',
    ];
    emailDraft = { to: channel.target, subject, body: lines.join('\n'), note: 'مسودة للمراجعة. تُرسل من بريد الجمعية الرسمي بواسطة المفوض، وتُرفق الملفات نفسها لا روابطها ما لم تطلب الجهة غير ذلك.' };
  }

  const steps = {
    email: ['راجع المسودة واستكمل الحقول المعلّمة.', 'أرفق الملفات من القائمة وتأكد من صلاحيتها.', 'أرسل من بريد الجمعية الرسمي.', 'سجّل تاريخ الإرسال ورقم أو موضوع الرسالة في مرحلة الطلب «تم التقديم».'],
    'portal-login': ['يسجّل المفوض الدخول بنفسه عبر النفاذ الوطني (لا تُحفظ بيانات دخوله في المرصد).', 'انسخ الحقول من الحزمة إلى نموذج البوابة، وارفع الملفات المطلوبة.', 'راجع الإقرارات قبل الإرسال؛ هي ملزمة للجمعية.', 'سجّل رقم الطلب وتاريخه في المرصد بعد الإرسال.'],
    'web-form': ['افتح الرابط وتحقق: هل يطلب دخولًا؟ هل هو نموذج الجهة الرسمي؟', 'انسخ الحقول وارفع الملفات.', 'احفظ إيصال أو رقم الطلب إن ظهر.', 'سجّل رقم الطلب وتاريخه في المرصد.'],
    unknown: ['افتح الإعلان الرسمي وحدد طريقة التقديم.', 'سجّل رابط التقديم أو البريد في سجل الفرصة ثم أعد توليد الحزمة.'],
  }[channel.channel];

  return {
    generatedAt: readiness?.generatedAt || new Date().toISOString(),
    title: opportunity.title || '',
    channel,
    submittedBy: 'ممثل الجمعية المفوض — المرصد لا يرسل الطلبات',
    readyToSubmit: blockers.length === 0 && missingFields.length === 0 && missingAttachments.filter(item => item.status !== 'يحتاج مراجعة يدوية').length === 0,
    blockers,
    deadline: window?.deadline || null,
    fields,
    missingFields,
    attachments: uniqueAttachments,
    missingAttachments,
    emailDraft,
    steps,
  };
}

/**
 * Restates a project's documented per-case cost in a funder's per-case format.
 * Uses only the project's documented cost and the funder's published reference value.
 */
function funderBudget({ funder, need }) {
  const unitCosts = Array.isArray(funder?.unitCosts) ? funder.unitCosts : [];
  if (!unitCosts.length) return null;
  const fmt = value => `${Number(value).toLocaleString('en-US')} ريال`;
  const documented = need && need.costPerCase !== null && need.costPerCase !== undefined && need.costSource && need.costSourceCheckedAt;
  if (!documented) return { funder: funder['الجهة'], references: unitCosts, lines: [], note: need ? 'سجّل تكلفة الحالة الموثقة (مع مصدرها وتاريخها) وعدد الحالات في المشروع لحساب الطلب بصيغة الجهة.' : 'اربط الفرصة بمشروع لحساب الطلب بصيغة الجهة.' };
  const unit = unitCosts[0];
  const cost = Number(need.costPerCase), cap = Number(unit.amount), count = Number.isInteger(need.caseCount) ? need.caseCount : null;
  const perCaseFromFunder = Math.min(cost, cap), perCaseGap = Math.max(cost - cap, 0);
  const lines = [
    `تكلفة الحالة لدى قلبي: ${fmt(cost)} (المصدر: ${need.costSource} · ${need.costSourceCheckedAt})`,
    `القيمة المرجعية لدى الجهة (${unit.item}): ${fmt(cap)} ${unit.unit ? `— ${unit.unit}` : ''}`.trim(),
    `الممكن طلبه من الجهة للحالة: ${fmt(perCaseFromFunder)}${perCaseGap ? `؛ والفرق ${fmt(perCaseGap)} للحالة يُغطّى من مصدر آخر` : ''}`,
  ];
  if (count !== null) lines.push(`لـ${count} حالة: الطلب من الجهة ${fmt(perCaseFromFunder * count)}، والتكلفة الكلية ${fmt(cost * count)}${perCaseGap ? `، والفجوة ${fmt(perCaseGap * count)}` : ''}`);
  else lines.push('سجّل عدد الحالات المستهدفة في المشروع لحساب الإجمالي.');
  return { funder: funder['الجهة'], references: unitCosts, lines, note: unit.note || '' };
}

/**
 * Draft outreach letter to a company's CSR department, from recorded data only.
 * Missing parts are left as visible placeholders for the team to complete.
 */
function proposalLetter({ partner, need, profile }) {
  const answer = key => (profile?.answers || []).find(item => item.key === key && item.text)?.text || '';
  const missing = [];
  const pick = (value, label) => { if (value) return value; missing.push(label); return `[يُستكمل: ${label}]`; };
  const amount = need && need.requiredAmount !== null && need.requiredAmount !== undefined && need.costSource && need.costSourceCheckedAt ? `${Number(need.requiredAmount).toLocaleString('en-US')} ${need.unit || 'ريال'}` : '';
  const impact = (profile?.impact || []).slice(0, 4).map(item => `- ${item.label}: ${Number(item.value).toLocaleString('en-US')} ${item.unit || ''}${item.period ? ` (${item.period})` : ''}`.trim());
  const lines = [
    `السادة/ ${partner.name}${partner.contactName ? ` — عناية ${partner.contactName}${partner.contactRole ? `، ${partner.contactRole}` : ''}` : ' — إدارة المسؤولية الاجتماعية'} المحترمين`,
    'السلام عليكم ورحمة الله وبركاته،',
    '',
    pick(answer('about'), 'نبذة عن الجمعية (بنك الإجابات)'),
    '',
    `نتطلع إلى شراكتكم في مشروع «${need ? need.name : pick('', 'المشروع المقترح')}».`,
    need ? pick(need.projectSummary, 'ملخص المشروع') : '',
    need ? `الفئة المستفيدة: ${pick(need.targetBeneficiaries, 'الفئة المستفيدة')}` : '',
    need ? `الأثر المتوقع: ${pick(need.expectedImpact, 'الأثر المتوقع')}` : '',
    need ? `التكلفة: ${amount || pick('', 'المبلغ المطلوب الموثق بمصدر وتاريخ')}` : '',
    '',
    ...(impact.length ? ['من إنجازات الجمعية الموثقة:', ...impact, ''] : []),
    answer('track-record') ? `سوابق الجمعية:
${answer('track-record')}
` : '',
    'يسعدنا عرض المشروع في اجتماع، وتزويدكم بالقوائم المالية والتراخيص وتقارير الأثر.',
    '',
    '[اسم ممثل الجمعية المفوض وصفته ووسيلة التواصل]',
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '');
  return { subject: `مقترح شراكة: ${need ? need.name : 'مشروعات جمعية قلبي'} — جمعية قلبي`, body: lines.join('\n'), missing, note: 'مسودة للمراجعة؛ تُرسل من بريد الجمعية بعد استكمال الحقول المعلّمة وإرفاق ملف المشروع.' };
}

module.exports = { classifyChannel, buildSubmissionPackage, funderBudget, proposalLetter, CHANNEL_LABELS };
