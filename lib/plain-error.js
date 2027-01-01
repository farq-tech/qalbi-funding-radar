'use strict';
// Why a source could not be checked, said plainly for the team: what happened and what to do. The original
// technical text stays in the operational logs; screens show this.
const RULES = [
  [/RELAY_(?:DOWN|407)/, 'الخادم الوسيط داخل المملكة متوقف أو يرفض الاتصال؛ أبلغ مسؤول النظام'],
  [/blocked-by-robots|robots\.txt/i, 'الموقع لا يسمح بالفحص الآلي؛ افتحه يدويًا'],
  [/HTTP 40[13]\b/, 'الموقع يرفض الفحص الآلي؛ افتحه يدويًا'],
  [/HTTP 4(04|10)\b/, 'الصفحة لم تعد موجودة في الموقع؛ حدّث رابطها'],
  [/HTTP 429\b/, 'الموقع طلب التمهل؛ يُعاد الفحص لاحقًا تلقائيًا'],
  [/HTTP 5\d\d\b/, 'موقع الجهة متعطل الآن؛ يُعاد الفحص تلقائيًا'],
  [/ENOTFOUND|EAI_AGAIN/, 'عنوان الموقع غير موجود أو تغيّر؛ تحقق من الرابط'],
  [/timeout|timed out|aborted|ETIMEDOUT/i, 'الموقع لم يستجب في الوقت المحدد؛ يُعاد الفحص تلقائيًا'],
  [/CERT|certificate|SSL|TLS/i, 'شهادة أمان الموقع غير صالحة؛ يُعاد الفحص لاحقًا'],
  [/ECONNREFUSED|ECONNRESET|EPIPE|socket|fetch failed|network/i, 'تعذر الاتصال بالموقع؛ يُعاد الفحص تلقائيًا'],
];
/** A plain Arabic sentence for a technical error; Arabic text already written for people passes through. */
function plainError(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  for (const [re, plain] of RULES) if (re.test(raw)) return plain;
  return /[؀-ۿ]/.test(raw) ? raw : 'تعذر فحص المصدر؛ يُعاد الفحص تلقائيًا';
}
module.exports = { plainError };
