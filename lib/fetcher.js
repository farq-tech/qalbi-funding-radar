'use strict';
// Polite HTTP access for the monitor: honours robots.txt (including
// Crawl-delay), spaces requests to the same host, and respects Retry-After.

const USER_AGENT_TOKEN = 'QalbiOpportunityRadar';
const ROBOTS_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CRAWL_DELAY_MS = 10_000;

function hostInterval() { return Math.max(0, Number(process.env.MONITOR_HOST_INTERVAL_MS ?? 1500)); }

/** Parses robots.txt into the rule group applying to our agent (or "*"). */
function parseRobots(body) {
  const groups = [];
  let current = null, lastWasAgent = false;
  for (const rawLine of String(body || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const match = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const field = match[1].toLowerCase(), value = match[2].trim();
    if (field === 'user-agent') {
      if (!lastWasAgent || !current) { current = { agents: [], rules: [], crawlDelay: null }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'allow' || field === 'disallow') { if (value || field === 'allow') current.rules.push({ allow: field === 'allow', path: value }); }
    else if (field === 'crawl-delay') { const seconds = Number(value); if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelay = seconds; }
  }
  const ours = groups.find(group => group.agents.some(agent => agent && agent !== '*' && USER_AGENT_TOKEN.toLowerCase().includes(agent)));
  const any = groups.find(group => group.agents.includes('*'));
  const group = ours || any || { rules: [], crawlDelay: null };
  return { rules: group.rules, crawlDelay: group.crawlDelay };
}

function ruleMatches(rulePath, target) {
  if (!rulePath) return false;
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath).split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(target);
}

/** Longest matching rule wins; Allow wins ties (RFC 9309). */
function isAllowed(robots, url) {
  const parsed = new URL(url);
  let target = parsed.pathname + parsed.search;
  try { target = decodeURI(target); } catch {}
  let best = null;
  for (const rule of robots.rules) {
    let rulePath = rule.path;
    try { rulePath = decodeURI(rulePath); } catch {}
    if (!ruleMatches(rulePath, target)) continue;
    if (!best || rulePath.length > best.len || (rulePath.length === best.len && rule.allow)) best = { len: rulePath.length, allow: rule.allow };
  }
  return best ? best.allow : true;
}

function createFetcher({ fetchImpl = (...args) => globalThis.fetch(...args), headers = {}, now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const robotsCache = new Map();
  const hostQueues = new Map();

  // Concurrent first requests to one site share a single robots.txt fetch.
  const robotsInFlight = new Map();
  function robotsFor(origin) {
    const cached = robotsCache.get(origin);
    if (cached && now() - cached.at < ROBOTS_TTL_MS) return Promise.resolve(cached.robots);
    if (robotsInFlight.has(origin)) return robotsInFlight.get(origin);
    const pending = loadRobots(origin).finally(() => robotsInFlight.delete(origin));
    robotsInFlight.set(origin, pending);
    return pending;
  }
  async function loadRobots(origin) {
    let robots = { rules: [], crawlDelay: null, status: 'unavailable' };
    try {
      const response = await fetchImpl(`${origin}/robots.txt`, { headers: { ...headers, accept: 'text/plain' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
      if (response.ok) robots = { ...parseRobots((await response.text()).slice(0, 500_000)), status: 'ok' };
      else if (response.status === 401 || response.status === 403) robots = { rules: [{ allow: false, path: '/' }], crawlDelay: null, status: `http-${response.status}` };
      else robots.status = `http-${response.status}`;
    } catch { robots.status = 'unreachable'; }
    robotsCache.set(origin, { at: now(), robots });
    return robots;
  }

  /** Serialises requests per host with a minimum spacing (and Crawl-delay). */
  function throttle(host, delayMs, task) {
    const previous = hostQueues.get(host) || Promise.resolve();
    const run = previous.then(() => task());
    // The next request to this host waits for this one plus the spacing; the caller does not.
    hostQueues.set(host, run.catch(() => {}).then(() => (delayMs > 0 ? sleep(delayMs) : undefined)));
    return run;
  }

  /**
   * Fetches a registered page. Throws { robotsBlocked: true } when robots.txt
   * disallows it, so callers can report the reason instead of "no results".
   */
  async function politeFetch(url, options = {}, { checkRobots = true, timeoutMs = 0 } = {}) {
    const parsed = new URL(url);
    let delay = hostInterval();
    if (checkRobots) {
      const robots = await robotsFor(parsed.origin);
      if (robots.crawlDelay !== null) delay = Math.max(delay, Math.min(robots.crawlDelay * 1000, MAX_CRAWL_DELAY_MS));
      if (!isAllowed(robots, url)) {
        const error = new Error('ملف robots.txt في موقع الجهة لا يسمح بفحص هذه الصفحة آليًا؛ راجعها يدويًا.');
        error.robotsBlocked = true; error.noRetry = true;
        throw error;
      }
    }
    // The timeout starts when the request is actually sent, not while it waits behind
    // other requests to the same host; it also bounds reading the body (same signal).
    return throttle(parsed.host, delay, () => {
      const signals = [options.signal, timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null].filter(Boolean);
      const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
      return fetchImpl(url, { ...options, ...(signal ? { signal } : {}), headers: { ...headers, ...(options.headers || {}) } });
    });
  }

  return { politeFetch, robotsFor, isAllowed, clearCache: () => robotsCache.clear() };
}

/** Parses Retry-After (seconds or HTTP date) into milliseconds. */
function retryAfterMs(value, nowMs = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - nowMs) : null;
}

function charsetOf(contentType, head) {
  const declared = String(contentType || '').match(/charset\s*=\s*["']?([\w.:-]+)/i)?.[1];
  if (declared) return declared;
  // <meta charset="windows-1256"> or <meta http-equiv="Content-Type" content="text/html; charset=windows-1256">
  return head.match(/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i)?.[1] || 'utf-8';
}
function decode(bytes, label) {
  try { return new TextDecoder(label).decode(bytes); }
  catch { return new TextDecoder('utf-8').decode(bytes); }
}
/**
 * Reads a response body with a byte cap (never buffers more than maxBytes) and
 * decodes it with the declared charset (header, then <meta>), so pages served as
 * windows-1256 are read as Arabic instead of mojibake. `binary` returns the bytes as they are (a PDF).
 */
async function readBody(response, { maxBytes = 3_000_000, binary = false } = {}) {
  const tooLarge = () => Object.assign(new Error('الصفحة أكبر من الحد المسموح'), { noRetry: true, tooLarge: true });
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) { try { await response.body?.cancel?.(); } catch {} throw tooLarge(); }
  let bytes;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { try { await reader.cancel(); } catch {} throw tooLarge(); }
      chunks.push(value);
    }
    bytes = Buffer.concat(chunks.map(chunk => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)));
  } else if (typeof response.arrayBuffer === 'function') {
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw tooLarge();
  } else {
    const textBody = String(await response.text());
    if (Buffer.byteLength(textBody) > maxBytes) throw tooLarge();
    return textBody;
  }
  if (binary) return bytes;
  const head = bytes.subarray(0, 4096).toString('latin1');
  return decode(bytes, charsetOf(response.headers?.get?.('content-type'), head));
}

module.exports = { createFetcher, parseRobots, isAllowed, retryAfterMs, readBody, USER_AGENT_TOKEN };
