'use strict';
// Review item 37: a copy of each daily backup in storage apart from the server's own disk, so losing the volume
// does not lose the backups with it. Any S3-compatible bucket works (a Railway bucket, or another provider);
// requests are signed with AWS Signature V4, no SDK needed. Off until every BACKUP_S3_* setting is present.
// The keys come from secret environment variables only and are never logged.
const crypto = require('node:crypto');

function config(env = process.env) {
  const c = {
    endpoint: String(env.BACKUP_S3_ENDPOINT || '').replace(/\/+$/, ''),
    bucket: env.BACKUP_S3_BUCKET || '',
    region: env.BACKUP_S3_REGION || 'auto',
    accessKey: env.BACKUP_S3_ACCESS_KEY_ID || '',
    secretKey: env.BACKUP_S3_SECRET_ACCESS_KEY || '',
    prefix: String(env.BACKUP_S3_PREFIX || 'radar-backups/').replace(/^\/+/, ''),
  };
  c.on = Boolean(/^https:\/\//.test(c.endpoint) || (env.NODE_ENV !== 'production' && /^http:\/\/127\.0\.0\.1:\d+$/.test(c.endpoint))) && Boolean(c.bucket && c.accessKey && c.secretKey);
  return c;
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const encodeKey = (key) => key.split('/').map(encodeURIComponent).join('/');

/** Signs one request (path-style URL: endpoint/bucket/key). Exported for the test. */
function sign({ method, url, body, c, now = new Date() }) {
  const u = new URL(url);
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = sha(body || '');
  const headers = { host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const signed = Object.keys(headers).sort();
  const canonical = [method, u.pathname, u.searchParams.toString(), ...signed.map((h) => `${h}:${headers[h]}`), '', signed.join(';'), payloadHash].join('\n');
  const scope = `${day}/${c.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${c.secretKey}`, day), c.region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${c.accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}` };
}

async function upload(name, body, env = process.env) {
  const c = config(env);
  if (!c.on) return { uploaded: false, reason: 'off' };
  const url = `${c.endpoint}/${encodeURIComponent(c.bucket)}/${encodeKey(c.prefix + name)}`;
  const headers = sign({ method: 'PUT', url, body, c });
  const response = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'application/gzip' }, body, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw Object.assign(new Error(`offsite upload failed with HTTP ${response.status}`), { status: response.status });
  return { uploaded: true, key: c.prefix + name, bytes: body.length };
}

async function download(name, env = process.env) {
  const c = config(env);
  if (!c.on) throw new Error('offsite storage is off');
  const url = `${c.endpoint}/${encodeURIComponent(c.bucket)}/${encodeKey(c.prefix + name)}`;
  const response = await fetch(url, { headers: sign({ method: 'GET', url, body: '', c }), signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw Object.assign(new Error(`offsite download failed with HTTP ${response.status}`), { status: response.status });
  return Buffer.from(await response.arrayBuffer());
}

module.exports = { config, sign, upload, download };
