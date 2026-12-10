'use strict';
// Duplicate funders: the same body recorded twice (two spellings, or the same official site).
// Merging keeps one record. The other is hidden with «mergedInto» (never deleted) and what points to it moves over:
// the application record, the team's fit decision, open tasks and directory records. A safety backup is taken first.
const { normalizeName, urlHost } = require('./core');

// Words that do not tell two funders apart (compared after normalizeName: أ→ا, ة→ه, ى→ي).
const FILLER = new Set(['مؤسسه', 'موسسه', 'وقف', 'اوقاف', 'الخيريه', 'خيريه', 'الاهليه', 'اهليه', 'المانحه', 'جمعيه', 'صندوق', 'شركه', 'برنامج', 'الشيخ', 'الامير', 'ال', 'و', 'بن', 'ابن']);
const core = name => normalizeName(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).map(w => w.replace(/^ال(?=\S{3,})/, '')).filter(w => w && !FILLER.has(w) && !FILLER.has(`ال${w}`)).join(' ');
const SHARED_HOSTS = /(^|\.)(gov\.sa|ncnp\.gov\.sa|twitter\.com|x\.com|linkedin\.com|instagram\.com|facebook\.com|wa\.me|linktr\.ee|google\.com)$/i;

function siteOf(donor, records = []) {
  const urls = [donor['رابط الموقع الرسمي'], ...records.map(r => r.website?.url || r.fields?.['الموقع الإلكتروني'])];
  for (const url of urls) { const host = urlHost(url); if (host && !SHARED_HOSTS.test(host)) return host; }
  return '';
}

/** Groups of funders that look like one body: same official site, or the same name once filler words are removed. */
function duplicateGroups(donors, recordsByDonor = new Map()) {
  const byKey = new Map();
  const add = (key, d, why) => { if (!key) return; const g = byKey.get(key) || { key, why, ids: new Set() }; g.ids.add(String(d.id)); byKey.set(key, g); };
  for (const d of donors) {
    add(siteOf(d, recordsByDonor.get(String(d.id)) || []) && `site:${siteOf(d, recordsByDonor.get(String(d.id)) || [])}`, d, 'site');
    const name = core(d['الجهة']);
    if (name.length >= 4) add(`name:${name}`, d, 'name');
  }
  const byId = new Map(donors.map(d => [String(d.id), d]));
  const seen = new Set(), groups = [];
  for (const g of byKey.values()) {
    if (g.ids.size < 2) continue;
    const ids = [...g.ids].sort((a, b) => Number(a) - Number(b)), sig = ids.join('|');
    if (seen.has(sig)) continue;
    seen.add(sig);
    groups.push({
      why: g.why === 'site' ? `الموقع نفسه: ${g.key.slice(5)}` : 'الاسم نفسه بعد حذف الكلمات العامة',
      funders: ids.map(id => { const d = byId.get(id); return { id: Number(id), name: d['الجهة'], site: d['رابط الموقع الرسمي'] || '', custom: Boolean(d.directoryKey || d.custom || d.createdAt), records: (recordsByDonor.get(id) || []).length }; }),
    });
  }
  return { groups, total: groups.length };
}

/** Moves what points at «merge» to «keep», then hides «merge». Never overwrites what «keep» already has. */
function mergeDonors(db, { keep, merge, by, today }) {
  const k = String(keep.id), m = String(merge.id), moved = { application: false, fit: false, tasks: 0, records: 0, kept: [] };
  db.applications = db.applications || {};
  if (db.applications[m]) {
    if (!db.applications[k]) { db.applications[k] = db.applications[m]; delete db.applications[m]; moved.application = true; }
    else moved.kept.push('application');
  }
  db.fitReviews = db.fitReviews || {};
  if (db.fitReviews[m]) {
    if (!db.fitReviews[k]) { db.fitReviews[k] = db.fitReviews[m]; moved.fit = true; }
    delete db.fitReviews[m];
  }
  for (const t of db.tasks || []) if (t.relatedType === 'جهة دعم' && String(t.relatedId) === m) { t.relatedId = k; moved.tasks++; }
  for (const r of Object.values(db.directory?.records || {})) if (String(r.donorId ?? '') === m) { r.donorId = keep.id; moved.records++; }
  db.donorUpdates = db.donorUpdates || {};
  db.donorUpdates[m] = { ...(db.donorUpdates[m] || {}), mergedInto: keep.id, mergedBy: by, mergedAt: today, mergedName: merge['الجهة'] };
  return moved;
}

module.exports = { duplicateGroups, mergeDonors, core };
