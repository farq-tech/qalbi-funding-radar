'use strict';
// Minimal structured logger (one JSON object per line). Values whose key looks
// sensitive are redacted so passwords, tokens, push keys and cookies never reach logs.

const SENSITIVE = /pass(?:word)?|secret|token|cookie|authorization|^auth$|p256dh|private|vapid|endpoint|session/i;

function redact(value, depth = 0) {
  if (value instanceof Error) return { message: value.message, code: value.code || value.cause?.code || undefined, status: value.status || undefined };
  if (!value || typeof value !== 'object') return typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (depth > 3) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redact(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = SENSITIVE.test(key) ? '[redacted]' : redact(item, depth + 1);
  return out;
}

function write(level, event, fields = {}) {
  if (process.env.LOG_SILENT === '1') return;
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, ...redact(fields) });
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}

module.exports = {
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
  redact,
};
