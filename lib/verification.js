'use strict';
// Derives an explicit "how sure are we" state for an opportunity. Automated
// monitoring output is never treated as confirmed: only a recent team check
// (with a named reviewer) can make a window "confirmed". A passed deadline is a
// date fact and always closes the window. A missing deadline stays missing.
const { isPastDeadline, isRecentVerification, isIsoDay, daysUntil } = require('./core');

const VERIFICATION_DAYS = 7;
const LABELS = {
  'closed-by-deadline': 'مغلقة: انقضى الموعد النهائي',
  'team-verified': 'متحقق منها من الفريق',
  'needs-verification': 'تحتاج تحققًا',
};

/**
 * @param {object} p
 * @param {'auto'|'manual'|'donor'} p.kind
 * @param {string} p.detectedWindowStatus  status inferred by monitoring (or entered without verification)
 * @param {string} p.teamWindowStatus      status recorded by a named team member, if any
 * @param {string} p.teamVerifiedBy
 * @param {string} p.teamVerifiedAt
 * @param {string|null} p.deadline
 * @param {string} [p.lastSeen]            last time monitoring saw the item
 * @param {object} [p.source]              { lastSuccessAt, lastAttemptAt, lastError, consecutiveFailures }
 * @param {number} [p.intervalHours]
 */
function verificationState(p, now = new Date()) {
  const reasons = [];
  const deadline = isIsoDay(p.deadline) ? p.deadline : null;
  const deadlinePassed = isPastDeadline(deadline, now);
  const teamFresh = Boolean(String(p.teamVerifiedBy || '').trim()) && isRecentVerification(p.teamVerifiedAt, VERIFICATION_DAYS, now.getTime());
  const intervalMs = Math.max(6, Number(p.intervalHours) || 24) * 3600000;
  const source = p.source || null;
  let stale = false;

  if (p.kind === 'auto') {
    reasons.push('رُصدت آليًا؛ الحالة المستنتجة من صفحة المصدر ليست تأكيدًا.');
    const seen = Date.parse(p.lastSeen || '');
    const success = Date.parse(source?.lastSuccessAt || '');
    if (Number.isFinite(success) && Number.isFinite(seen) && success - seen > 60 * 60 * 1000) {
      stale = true;
      reasons.push('لم تظهر الفرصة في آخر فحص ناجح لمصدرها؛ ربما حُذفت أو تغيّر عنوانها.');
    }
    if (source?.lastError) {
      stale = true;
      reasons.push(`آخر محاولة لفحص المصدر فشلت: ${String(source.lastError).slice(0, 160)}`);
    }
    if (Number.isFinite(success) && now.getTime() - success > 2 * intervalMs + 86400000) {
      stale = true;
      reasons.push('بيانات المصدر قديمة؛ لم ينجح فحصه منذ مدة أطول من دورتين.');
    } else if (!Number.isFinite(success) && source && !source.manualOnly) {
      stale = true;
      reasons.push('لم يسجَّل فحص ناجح لهذا المصدر بعد.');
    }
  }
  if (!deadline) reasons.push('لا يوجد موعد نهائي معلن في البيانات المسجلة؛ لا يُفترض موعد.');
  if (!teamFresh) reasons.push(p.teamVerifiedAt ? 'انتهت صلاحية آخر تحقق للفريق (٧ أيام).' : 'لم يسجل الفريق تحققًا من نافذة التقديم.');

  let state;
  if (deadlinePassed) state = 'closed-by-deadline';
  else if (teamFresh && (p.teamWindowStatus || '') !== 'يحتاج تحقق' && !stale) state = 'team-verified';
  else state = 'needs-verification';

  const confirmedWindowStatus = state === 'closed-by-deadline' ? 'مغلق' : state === 'team-verified' ? p.teamWindowStatus : 'يحتاج تحقق';
  return {
    state,
    label: LABELS[state],
    basis: state === 'closed-by-deadline' ? 'deadline-date' : state === 'team-verified' ? 'team' : p.kind === 'auto' ? 'automated' : 'unverified-entry',
    confirmedWindowStatus,
    detectedWindowStatus: p.detectedWindowStatus || 'يحتاج تحقق',
    deadline,
    deadlineDaysLeft: deadline ? daysUntil(deadline, now) : null,
    teamVerifiedBy: teamFresh ? p.teamVerifiedBy : '',
    teamVerifiedAt: p.teamVerifiedAt || '',
    stale,
    sourceLastSuccessAt: source?.lastSuccessAt || null,
    sourceLastError: source?.lastError || null,
    reasons: state === 'team-verified' ? [] : reasons,
    // Why it is «غير متحقق», in the three kinds the team acts on: not reviewed, source check failed, sources disagree.
    why: state === 'needs-verification' ? [
      ...(p.kind === 'auto' && (source?.lastError || (source && !source.manualOnly && !Number.isFinite(Date.parse(source?.lastSuccessAt || '')))) ? [{ key: 'check-failed', text: source?.lastError ? `فشل آخر فحص للمصدر: ${String(source.lastError).slice(0, 160)}` : 'لم ينجح فحص المصدر بعد' }] : []),
      ...(teamFresh && p.teamWindowStatus && p.detectedWindowStatus && p.detectedWindowStatus !== 'يحتاج تحقق' && p.teamWindowStatus !== 'يحتاج تحقق' && p.teamWindowStatus !== p.detectedWindowStatus ? [{ key: 'conflict', text: `تعارض في المصادر: الفريق سجّل «${p.teamWindowStatus}» والمصدر يظهر «${p.detectedWindowStatus}»` }] : []),
      ...(!teamFresh ? [{ key: 'not-reviewed', text: p.teamVerifiedAt ? 'مضى على آخر مراجعة أكثر من ٧ أيام' : 'لم يراجعها أحد من الفريق بعد' }] : []),
      ...(teamFresh && stale ? [{ key: 'check-failed', text: 'المصدر لم يؤكدها في آخر فحص ناجح' }] : []),
    ] : [],
  };
}

module.exports = { verificationState, VERIFICATION_DAYS };
