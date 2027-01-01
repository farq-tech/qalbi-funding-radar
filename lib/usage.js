'use strict';
// Who uses the radar: visits by signed-in people, kept apart from the change log because sign-in times are for
// the Qalbi administrator alone. A visit is one stretch of use: a page opened or a change saved within 30 minutes
// of the last one belongs to it. Background reads never count. Kept: name, role, kind of device, pages, times.
// Never kept: IP address, the full user agent, or what was typed or searched.
const crypto = require('node:crypto');
const log = require('./log');
const { ACTIVITY_TYPES } = require('./operations');
const { riyadhDate } = require('./core');

const GAP_MS = 30 * 60 * 1000;
const KEEP_DAYS = 180;
const DAY_MS = 86_400_000;

/** «كروم على ويندوز»: enough to tell a desk computer from a phone, no more. */
function deviceOf(userAgent) {
  const ua = String(userAgent || '');
  const os = /iPhone/.test(ua) ? 'آيفون' : /iPad/.test(ua) ? 'آيباد' : /Android/.test(ua) ? 'أندرويد' : /Windows/.test(ua) ? 'ويندوز' : /Mac OS X|Macintosh/.test(ua) ? 'ماك' : /CrOS|Linux/.test(ua) ? 'لينكس' : '';
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? 'إيدج' : /SamsungBrowser/.test(ua) ? 'متصفح سامسونج' : /OPR\/|Opera/.test(ua) ? 'أوبرا' : /Firefox|FxiOS/.test(ua) ? 'فايرفوكس' : /Chrome|CriOS/.test(ua) ? 'كروم' : /Safari/.test(ua) ? 'سفاري' : '';
  return browser && os ? `${browser} على ${os}` : browser || os || 'جهاز غير معروف';
}

function createUsage({ store, now = () => Date.now() }) {
  const open = new Map();
  let queue = Promise.resolve();
  async function record(session, { page = '', signIn = false, userAgent = '' }) {
    const at = now(), iso = new Date(at).toISOString(), device = deviceOf(userAgent), sub = String(session.sub || session.name || ''), key = `${sub}|${device}`;
    let visit = open.get(key);
    // After a restart the visit in progress is picked up again rather than counted twice.
    if (!visit) visit = (await store().readVisits({ since: new Date(at - GAP_MS).toISOString() })).find(v => v.sub === sub && v.device === device);
    if (!visit || at - Date.parse(visit.lastAt) > GAP_MS) {
      visit = { id: crypto.randomUUID(), sub, device, startedAt: iso, signedIn: false, pages: [] };
      await store().deleteVisitsBefore(new Date(at - KEEP_DAYS * DAY_MS).toISOString());
    }
    Object.assign(visit, { name: session.name || '', role: session.role || '', lastAt: iso });
    if (signIn) visit.signedIn = true;
    if (page && !visit.pages.includes(page)) visit.pages.push(page);
    open.set(key, visit);
    await store().saveVisit(visit);
  }
  return {
    /** Never throws and never holds up the request it belongs to: a lost line is logged. */
    touch(session, details = {}) {
      if (!session) return Promise.resolve();
      queue = queue.then(() => record(session, details)).catch(error => log.error('usage_save_failed', { error }));
      return queue;
    },
    /** Resolves once every visit reported so far is saved. */
    settled: () => queue,
  };
}

/**
 * @param {object[]} visits as stored, any order
 * @param {object[]} events the change log's entries; those with no name are the radar's own work and are left out
 * @param {{sub:string,name:string}|null} me the administrator reading the page
 */
function usageView({ visits = [], events = [], me = null, since = '' }) {
  const people = new Map(), entries = [];
  const meKey = me ? String(me.sub || me.name || '') : '';
  const person = (key, name, role = '') => {
    if (!people.has(key)) people.set(key, { key, name, role, me: Boolean(meKey) && key === meKey, visits: 0, changes: 0, lastAt: '', days: new Set() });
    return people.get(key);
  };
  const seen = (p, at) => { if (at > p.lastAt) p.lastAt = at; p.days.add(riyadhDate(new Date(at))); };
  for (const v of [...visits].sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    const p = person(v.sub, v.name, v.role);
    p.visits++; seen(p, v.lastAt); p.days.add(riyadhDate(new Date(v.startedAt)));
    entries.push({ kind: 'visit', key: p.key, name: p.name, at: v.startedAt, until: v.lastAt, device: v.device, signedIn: Boolean(v.signedIn), pages: v.pages || [], changes: [] });
  }
  const loose = new Map();
  for (const e of events) {
    // «qalbi-…» lines are the link with the Qalbi panel answering, not something the person changed.
    if (!e.by || !e.at || (since && e.at < since) || String(e.action || '').startsWith('qalbi-')) continue;
    const change = { at: e.at, typeLabel: ACTIVITY_TYPES[e.type] || e.type || '', action: e.action || '', summary: e.summary || '' };
    // The change log holds names, not accounts: the visit under way at that moment says whose it is. The visit is
    // touched just after the change is saved, hence the small margin.
    const visit = entries.find(x => x.kind === 'visit' && x.name === e.by && e.at >= x.at && Date.parse(e.at) <= Date.parse(x.until) + 60_000);
    const key = visit?.key || [...people.values()].find(p => p.name === e.by)?.key || (me?.name === e.by ? meKey : `name:${e.by}`);
    const p = person(key, e.by);
    p.changes++; seen(p, e.at);
    if (visit) { visit.changes.push(change); continue; }
    // Saved before visits were recorded: one line for each person and day.
    const group = `${key}|${riyadhDate(new Date(e.at))}`;
    if (!loose.has(group)) { const entry = { kind: 'changes', key, name: p.name, at: e.at, until: e.at, device: '', signedIn: false, pages: [], changes: [] }; loose.set(group, entry); entries.push(entry); }
    const entry = loose.get(group);
    if (e.at < entry.at) entry.at = e.at;
    if (e.at > entry.until) entry.until = e.at;
    entry.changes.push(change);
  }
  for (const entry of entries) entry.changes.sort((a, b) => a.at.localeCompare(b.at));
  return {
    people: [...people.values()].map(p => ({ ...p, days: p.days.size })).sort((a, b) => b.lastAt.localeCompare(a.lastAt)),
    entries: entries.sort((a, b) => b.at.localeCompare(a.at)),
  };
}

module.exports = { createUsage, usageView, deviceOf, GAP_MS, KEEP_DAYS };
