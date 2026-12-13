'use strict';
// «ملف التقديم كاملًا»: everything one case needs for one funder, in one printable file.
//   1. the verdict (ready, or what is missing and where to fix it)
//   2. the request letter (no patient identity)
//   3. the budget in the funder's format: the case's cost from the Qalbi platform, set against the funder's
//      published reference value when it has one
//   4. the answers from the answer bank, approved ones marked, drafts flagged
//   5. the attachments the funder asks for, each matched to a recorded document with its link, or marked missing
//   6. how and where to submit, and the steps after
// Only recorded facts. Nothing is sent: the authorised representative submits.

const { matchRequirements } = require('./readiness');
const { caseLetter, sourcedFundsWhat } = require('./focus');

const CHANNEL = { portal: 'بوابة الجهة', form: 'نموذج الجهة', email: 'البريد الإلكتروني', letter: 'خطاب رسمي' };
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const sar = v => `${Math.round(Number(v)).toLocaleString('en-US')} ريال`;

function budget({ q, unitCosts, today }) {
  const goal = num(q.goal), raised = num(q.raised), remaining = num(q.remaining);
  const source = `منصة قلبي بتاريخ ${today}`;
  const rows = [];
  if (goal !== null) rows.push({ label: 'التكلفة الإجمالية للحالة', amount: goal, source });
  if (raised !== null) rows.push({ label: 'ما جُمع حتى الآن', amount: raised, source });
  if (remaining !== null) rows.push({ label: 'المتبقي على الحالة', amount: remaining, source });
  if (remaining === null) return { rows, requested: null, gap: null, reference: null, note: 'المتبقي على الحالة غير متوفر من منصة قلبي؛ حدّث الربط قبل التقديم.' };
  const ref = (unitCosts || []).find(u => num(u.amount) !== null) || null;
  if (!ref) return { rows, requested: remaining, gap: 0, reference: null, note: 'لا تعلن الجهة قيمة مرجعية للحالة؛ المطلوب هو المتبقي على الحالة.' };
  const requested = Math.min(remaining, Number(ref.amount)), gap = remaining - requested;
  return {
    rows, requested, gap,
    reference: { item: ref.item || '', amount: Number(ref.amount), unit: ref.unit || '', note: ref.note || '' },
    note: gap ? `القيمة المرجعية لدى الجهة أقل من المتبقي؛ الفرق ${sar(gap)} يُغطّى من مصدر آخر.` : 'المتبقي ضمن القيمة المرجعية لدى الجهة.',
  };
}

/**
 * @param {object} p
 * @param {object} p.c        the Qalbi case (a need with .qalbi)
 * @param {object} p.donor    the funder record
 * @param {object|null} p.study the funder's official-site study
 * @param {object} p.profile  organization profile (withProfileDefaults)
 * @param {object[]} p.documents
 * @param {object} p.verdict  opportunityVerdict() for this funder
 * @param {string} p.today    YYYY-MM-DD
 */
function applicationFile({ c, donor, study = null, conflicts = [], profile = {}, documents = [], verdict, today, now = new Date() }) {
  const q = c.qalbi || {};
  const funder = { id: donor.id, name: donor['الجهة'], study, conflicts };


  const answers = (profile.answers || []).filter(a => a.text).map(a => ({ key: a.key, label: a.label, text: a.text, approved: a.status === 'معتمد', approvedBy: a.approvedBy || '' }));
  const drafts = answers.filter(a => !a.approved).map(a => a.label);

  const asked = [...(study?.requiredDocuments || []), ...String(donor['أبرز المتطلبات'] || '').split(/[،,\n]/)].map(s => s.trim()).filter(Boolean);
  const uniqueAsked = [...new Set(asked)];
  const attachments = uniqueAsked.length ? matchRequirements(uniqueAsked.join('\n'), documents, now).map(r => {
    const usable = r.matchedDocuments.filter(d => d.ok);
    return {
      requirement: r.requirement,
      status: usable.length ? 'جاهز' : r.groups.length ? 'ينقص' : 'يحتاج مراجعة',
      documents: usable.map(d => ({ name: d.displayName, period: d.periodLabel || '', url: d.url || '', expiresAt: d.expiresAt || '' })),
      fix: usable.length ? '' : '/requirements.html',
    };
  }) : [];

  const channelKey = study?.channel || '';
  const url = study?.applicationUrl || donor['رابط التقديم'] || study?.officialSite || '';
  const channel = {
    label: CHANNEL[channelKey] || (channelKey && channelKey !== 'غير معلن' ? channelKey : /^mailto:/i.test(url) ? CHANNEL.email : url ? 'الموقع الرسمي للجهة' : 'غير معلن'),
    url,
    notes: study?.applicationNotes || '',
    cycle: study?.cycle || '',
    deadline: study?.deadline || '',
  };

  const todo = [
    ...verdict.missing.map(m => ({ text: `استكمل: ${m.label}`, href: m.href })),
    ...attachments.filter(a => a.status === 'ينقص').map(a => ({ text: `أضف وثيقة: ${a.requirement}`, href: a.fix })),
    ...(drafts.length ? [{ text: `اعتمد الإجابات: ${drafts.join('، ')}`, href: '/needs.html#qalbi-profile' }] : []),
    ...(channel.url ? [] : [{ text: 'سجّل قناة التقديم الرسمية للجهة', href: `/organization.html?id=${donor.id}` }]),
  ];

  const b = budget({ q, unitCosts: donor.unitCosts, today });
  // The letter asks exactly what the budget asks, and lists the files this funder asks for when they are known.
  const files = attachments.flatMap(a => a.documents.map(d => d.name));
  const letter = caseLetter({ c, funder, documents, today, requested: b.requested, gap: b.gap, attachments: attachments.length ? [...new Set(files)] : null });
  return {
    generatedOn: today,
    title: `ملف التقديم · ${q.categoryLabel || q.groupLabel || 'حالة علاجية'} (${q.code}) إلى ${donor['الجهة']}`,
    funder: { id: donor.id, name: donor['الجهة'], officialName: study?.officialName || '', fundsWhat: sourcedFundsWhat(study, conflicts), grantSize: sourcedFundsWhat(study, conflicts) && !/غير\s+معلن/.test(study?.grantSize || '') ? study?.grantSize || '' : '', basisUrl: study?.basisUrl || study?.sources?.[0] || '', checkedAt: study?.checkedAt || '' },
    case: { id: c.id, code: q.code, label: q.categoryLabel || q.groupLabel || 'حالة علاجية', urgent: Boolean(q.urgent), deadline: q.deadline || '', url: q.url || '' },
    verdict,
    ready: verdict.level.startsWith('ready') && !todo.length,
    todo,
    letter,
    budget: b,
    answers,
    attachments,
    channel,
    steps: [
      'راجع الخطاب وأكمل ما بين الأقواس [ ].',
      'تأكد أن المبلغ المطلوب يطابق المتبقي على الحالة يوم الإرسال.',
      channel.url ? `قدّم عبر ${channel.label}: ${channel.url.replace(/^mailto:/i, '')}` : 'حدد قناة التقديم من الموقع الرسمي للجهة.',
      'أرفق الوثائق من القائمة نفسها (الملفات لا الروابط ما لم تطلب الجهة غير ذلك).',
      'سجّل تاريخ التقديم ورقم الطلب في مسار الطلبات.',
    ],
    privacy: 'لا يحمل الملف اسم المريض ولا بياناته؛ تُقدَّم عند الطلب بعد موافقته.',
    submittedBy: 'ممثل الجمعية المفوض — المرصد لا يرسل الطلبات',
  };
}

module.exports = { applicationFile, budget };
