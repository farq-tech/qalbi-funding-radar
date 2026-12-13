'use strict';
/**
 * Where each funder stands today: exactly one of four keys, so the four counts always add up to the number of funders.
 * Every answer carries its reason and the source it came from (the team's own check, or the official-site study with
 * its date). Nothing is guessed: a funder with no official channel or site is not called "open"; it goes to the bucket
 * whose next step is to contact it.
 *
 *   apply   «يمكن التقديم الآن»       the official site (or a named team check) says applications are open now, with a channel
 *   closed  «مغلقة الآن»              the team, the study or a past deadline says the window is closed or seasonal
 *   contact «بالتواصل المباشر»        a working official site that publishes no way to apply
 *   nosite  «لا موقع متاح»            no site, a site that would not open or is parked, a social page only, or not the funder's own site
 */
const KEYS = ['apply', 'closed', 'contact', 'nosite'];
const LABELS = { apply: 'يمكن التقديم الآن', closed: 'مغلقة الآن', contact: 'بالتواصل المباشر', nosite: 'لا موقع متاح' };
const NEXT = {
  apply: 'قدّم عبر القناة الرسمية',
  closed: 'انتظر الدورة القادمة؛ يتابعها الرصد',
  contact: 'تواصل مع الجهة بالهاتف أو البريد',
  nosite: 'تواصل مع الجهة بالهاتف من الدليل',
};
const CHANNEL_TEXT = { portal: 'بوابة إلكترونية', form: 'نموذج طلب', email: 'البريد الإلكتروني', letter: 'خطاب رسمي' };
const TEAM_FRESH_DAYS = 30;
const { applicationStatus } = require('./funder-check');
const DEAD_SITE = ['unreachable', 'parked', 'not-official', 'redirected-to-other'];

const clean = value => String(value ?? '').trim();
const isDay = value => /^20\d{2}-\d{2}-\d{2}$/.test(value);
const dayOf = value => clean(value).slice(0, 10);
function daysBetween(a, b) { return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000); }

/** The team's own recorded window for the funder, if it was checked by a named person within 30 days. */
function teamWindow(donor, today) {
  const by = clean(donor['آخر تحقق بواسطة الجمعية']), at = dayOf(donor['آخر تحقق']);
  if (!by || !isDay(at) || at > today || daysBetween(at, today) > TEAM_FRESH_DAYS) return null;
  const raw = clean(donor['نافذة مفتوحة الآن؟']);
  const status = raw === 'نعم' ? 'مفتوح' : raw === 'لا' ? 'مغلق' : raw;
  return ['مفتوح', 'مغلق', 'موسمي'].includes(status) ? { status, by, at } : null;
}

/**
 * funderStanding({ donor, study, monitorStatus, today }) → { key, label, reason, next, source, checkedAt }.
 * study is the normalised official-site study (lib/site-study.js) or null; monitorStatus is the funder's monitor
 * status (monitored | needs-fix | social-only | no-site | not-scheduled).
 */
function funderStanding({ donor = {}, study = null, monitorStatus = '', today = new Date().toISOString().slice(0, 10), openVisible = true }) {
  const out = (key, reason, source, checkedAt = '') => ({ key, label: LABELS[key], reason, next: NEXT[key], source, checkedAt });
  // Until the automatic check really runs, no funder is shown as open; the official-site answer waits in the reason.
  const openUnlessHidden = result => openVisible ? result : { ...out('contact', `${result.reason}؛ يظهر «يمكن التقديم الآن» بعد أن يعمل الفحص الآلي`, result.source, result.checkedAt), hiddenOpen: true };
  const deadline = dayOf(donor['الموعد النهائي']);
  const team = teamWindow(donor, today);
  const teamLink = clean(donor['رابط التقديم']);
  const teamSource = team ? `تحقق الفريق (${team.by})` : '';

  if (isDay(deadline) && deadline < today) return out('closed', `انتهى الموعد النهائي ${deadline}`, team ? teamSource : 'الموعد المسجل للجهة', team?.at || '');
  if (team?.status === 'مغلق' || team?.status === 'موسمي') return out('closed', team.status === 'موسمي' ? 'نافذة موسمية خارج موعدها' : 'النافذة مغلقة', teamSource, team.at);
  if (team?.status === 'مفتوح' && (teamLink || clean(donor['قناة التقديم']))) return openUnlessHidden(out('apply', teamLink ? 'رابط تقديم سجّله الفريق' : `قناة التقديم: ${clean(donor['قناة التقديم'])}`, teamSource, team.at));

  if (study) {
    const src = 'من الموقع الرسمي', at = study.checkedAt || '';
    const status = applicationStatus(study), usable = study.siteStatus !== 'not-official' && study.siteStatus !== 'parked' && study.checkStatus !== 'failed';
    if (status === 'closed') return out('closed', 'التقديم غير متاح الآن', src, at);
    if (status === 'seasonal') return out('closed', `التقديم موسمي${clean(study.cycle) && !/غير معلن/.test(study.cycle) ? `: ${clean(study.cycle).slice(0, 80)}` : ''}`, src, at);
    // «يمكن التقديم الآن» only when the official page says applications are open; a portal alone is not an open door.
    if (status === 'open' && usable && (CHANNEL_TEXT[study.channel] || study.applicationUrl))
      return openUnlessHidden(out('apply', `التقديم مفتوح عبر ${CHANNEL_TEXT[study.channel] || 'رابط التقديم'}`, src, at));
    if (CHANNEL_TEXT[study.channel] && usable) return out('contact', `قناة التقديم ${CHANNEL_TEXT[study.channel]}، والموقع لا يعلن أن التقديم مفتوح الآن`, src, at);
    if (DEAD_SITE.includes(study.siteStatus) || !study.officialSite) {
      const why = { unreachable: 'تعذّر فتح الموقع عند الدراسة', parked: 'النطاق معروض للبيع أو متوقف', 'not-official': 'الرابط ليس موقع الجهة', 'redirected-to-other': 'الرابط يحوّل إلى جهة أخرى' }[study.siteStatus] || 'لا يوجد موقع رسمي';
      return out('nosite', why, src, at);
    }
    return out('contact', 'الموقع لا يعلن طريقة تقديم', src, at);
  }

  if (teamLink) return out('contact', 'رابط تقديم مسجل للجهة، وحالة التقديم غير معروفة', 'سجل الجهة', '');
  if (monitorStatus === 'monitored' || monitorStatus === 'not-scheduled') return out('contact', 'لم يُعلن رابط تقديم للجهة', 'سجل الجهة', '');
  return out('nosite', monitorStatus === 'social-only' ? 'حسابات تواصل اجتماعي فقط' : monitorStatus === 'needs-fix' ? 'رابط الموقع المسجل لا يصلح' : 'لا يوجد موقع رسمي مسجل', 'سجل الجهة', '');
}

function countStanding(items) {
  const counts = Object.fromEntries(KEYS.map(key => [key, 0]));
  for (const item of items) counts[item.key] += 1;
  return counts;
}

module.exports = { KEYS, LABELS, NEXT, funderStanding, countStanding };
