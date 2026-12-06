'use strict';
// Sends application emails from the association's own mailbox. Credentials come
// only from secret environment variables and are never logged or returned.
//   SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASS, SMTP_FROM
//   SMTP_SECURE=1 for implicit TLS (port 465)
//   SUBMISSION_ARCHIVE_EMAIL (optional): blind copy of every sent application
const nodemailer = require('nodemailer');

let transport = null;
let testTransport = null;

function config() {
  const from = String(process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();
  return {
    enabled: Boolean(testTransport || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && from)),
    from,
    archive: String(process.env.SUBMISSION_ARCHIVE_EMAIL || '').trim(),
  };
}

function getTransport() {
  if (testTransport) return testTransport;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === '1',
      requireTLS: process.env.SMTP_SECURE !== '1',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: 15000,
      socketTimeout: 30000,
    });
  }
  return transport;
}

const EMAIL = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)+$/i;

/** Sends one plain-text email. Throws a status-bearing error with an Arabic message. */
async function sendMail({ to, subject, text }) {
  const { enabled, from, archive } = config();
  if (!enabled) throw Object.assign(new Error('الإرسال بالبريد غير مهيأ على الخادم.'), { status: 503 });
  if (!EMAIL.test(String(to || '')) || /[\r\n]/.test(String(subject || ''))) throw Object.assign(new Error('عنوان المستلم أو موضوع الرسالة غير صالح.'), { status: 400 });
  try {
    const info = await getTransport().sendMail({ from, to, bcc: archive && EMAIL.test(archive) ? archive : undefined, subject, text });
    return { messageId: String(info.messageId || ''), accepted: info.accepted || [], rejected: info.rejected || [] };
  } catch (error) {
    throw Object.assign(new Error('تعذر إرسال البريد عبر خادم بريد الجمعية؛ لم يُسجَّل أي تقديم. أعد المحاولة أو أرسل يدويًا.'), { status: 502, cause: error });
  }
}

module.exports = { config, sendMail, _setTransport: value => { testTransport = value; } };
