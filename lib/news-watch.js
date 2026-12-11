'use strict';
// «الجهات في الأخبار»: funders often announce a grant round, an open call or a partnership in the press and on X
// before (or instead of) their own website. This module builds the searches, reads the results and keeps only what
// is recent, names the funder and speaks of funding. Nothing here is treated as official: every item says where it
// was published and asks the team to confirm on the funder's own site or account.
//
// Sources: Bing News RSS (public, no key). X (recent posts) only when the operator sets X_BEARER_TOKEN; without it
// the radar says so instead of pretending to watch X.

const MAX_AGE_DAYS = 45;
const PER_RUN = 24;

// National funders, platforms and the companies whose CSR the funder review names (reports/…قلبي.md). type: how to search.
const NATIONAL = [
  ['صندوق دعم الجمعيات', 'grant'], ['صندوق الوقف الصحي', 'grant'], ['المركز الوطني لتنمية القطاع غير الربحي', 'grant'],
  ['منصة إحسان', 'platform'], ['مؤسسة سليمان الراجحي', 'grant'], ['مؤسسة عبدالله الراجحي', 'grant'], ['غروس', 'grant'],
  ['مؤسسة عبدالله العثيم', 'grant'], ['مؤسسة الثميري', 'grant'], ['مؤسسة السبيعي', 'grant'],
  ['أرامكو', 'csr'], ['سابك', 'csr'], ['مصرف الراجحي', 'csr'], ['البنك الأهلي السعودي', 'csr'], ['بنك الرياض', 'csr'],
  ['البنك السعودي الأول', 'csr'], ['stc', 'csr'], ['موبايلي', 'csr'], ['زين السعودية', 'csr'], ['بوبا العربية', 'csr'], ['التعاونية للتأمين', 'csr'],
];

// Searches by subject, to catch funders the radar does not know yet (a new fund, a new program).
const TOPICS = ['علاج غير القادرين صندوق', 'منح الجمعيات الصحية', 'دعم جمعيات مرضى القلب', 'مبادرة علاج مرضى القلب', 'منحة جمعيات أهلية السعودية', 'وقف صحي علاج المرضى'];
const SAUDI = /السعودية|السعودي|المملكة|الرياض|جدة|مكة|المدينة\s+المنورة|الدمام|القصيم|أبها|حائل|تبوك|جازان|نجران|الباحة|الجوف|الأحساء|واس|Saudi/i;

const GRANT_CUE = /منحة|منح\b|المنح|فتح\s+باب\s+(?:التقديم|التسجيل)|استقبال\s+(?:طلبات|الطلبات|المبادرات|المشاريع|المقترحات)|دعوة\s+(?:الجمعيات|للجمعيات)|برنامج\s+(?:دعم|منح|تمويل)|تمويل\s+(?:مشاريع|المشاريع|الجمعيات)|دعم\s+(?:الجمعيات|مشاريع)/;
// Support of any kind (an agreement, a new program or fund, a donation) counts only together with health.
const SUPPORT_CUE = /مسؤولية\s+اجتماعية|المسؤولية\s+الاجتماعية|شراكة|اتفاقية|مذكرة\s+تفاهم|يدعم|تدعم|دعم|تبرع|مبادرة|برنامج|صندوق|تمويل|يطلق|تطلق|إطلاق|تدشين|يدشن/;
const HEALTH_CUE = /صحي|صحة|القلب|قلب|مرضى|المرضى|علاج|طبي|طبية|مستشفى|مستشفيات|غير\s+القادرين|عمليات|جراح/;
// Same-named bodies abroad (a «صندوق دعم الجمعيات» exists elsewhere too): coverage that is plainly about another country is dropped.
const ABROAD_WORDS = ['مصر', 'المصري', 'المصرية', 'التضامن الاجتماعي', 'الأردن', 'الأردني', 'الأردنية', 'الزرقاء', 'الكويت', 'الكويتي', 'الكويتية', 'الإمارات', 'الإماراتي', 'الإماراتية', 'دبي', 'أبوظبي', 'قطر', 'القطري', 'القطرية', 'البحرين', 'سلطنة عمان', 'المغرب', 'المغربية', 'الجزائر', 'تونس', 'العراق', 'لبنان', 'سوريا', 'السودان', 'اليمن', 'ليبيا'];
// Whole words only (with a leading و/ب/ل/ف): «مصرف» is not «مصر».
const ABROAD = new RegExp(`(?<![\\u0600-\\u06FF])[وبلف]?(?:${ABROAD_WORDS.join('|')})(?![\\u0600-\\u06FF])`);

const clean = v => String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const fold = v => clean(v).normalize('NFKC').replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '').toLowerCase();

/** The names to search: the national list first, then the radar's own health funders, without repeats. */
function watchList(healthFunders = []) {
  const seen = new Set(), out = [];
  for (const [name, type] of [...NATIONAL, ...TOPICS.map(t => [t, 'topic']), ...healthFunders.map(n => [n, 'grant'])]) {
    const key = fold(name);
    if (!key || key.length < 3 || seen.has(key)) continue;
    seen.add(key); out.push({ name: clean(name), type });
  }
  return out;
}

/** The slice of the list this run searches; the cursor walks the whole list over successive runs. */
function batch(list, cursor = 0, size = PER_RUN) {
  if (!list.length) return { items: [], next: 0 };
  const start = cursor % list.length, items = [];
  for (let i = 0; i < Math.min(size, list.length); i++) items.push(list[(start + i) % list.length]);
  return { items, next: (start + items.length) % list.length };
}

// The funder's name alone: narrower searches return almost nothing from the news feed; the filter below decides.
function query({ name, type }) {
  if (type === 'topic') return name;
  return type === 'csr' ? `"${name}" جمعية` : `"${name}"`;
}
const bingUrl = q => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=ar&cc=SA`;

/** Bing's result link is a redirect carrying the article's address in `url`; the article itself is what the team opens. */
function articleUrl(link) {
  try {
    const u = new URL(clean(link));
    const inner = u.searchParams.get('url');
    const target = new URL(inner || u.href);
    return ['http:', 'https:'].includes(target.protocol) ? target.href : '';
  } catch { return ''; }
}

function parseRss(xml) {
  const items = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = t => { const x = m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return x ? clean(x[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')) : ''; };
    items.push({ title: tag('title'), url: articleUrl(tag('link')), description: tag('description'), published: tag('pubDate'), outlet: tag('News:Source') || tag('source') });
  }
  return items;
}

/** Keeps an item only if it is recent, names the funder, and speaks of funding (or, for a company, of health CSR). */
/**
 * Why an item is dropped, or '' when it is kept. Counting the reasons shows whether the filter is too strict:
 *   invalid · old · abroad · off-topic (a subject search with no Saudi health funding) · unnamed (the funder is not
 *   named) · no-cue (the funder is named, but nothing about a grant, support or health besides its own name)
 * «no-cue» items are the near misses the team may want to read: the funder was in the news.
 */
function dropReason(item, { name, type }, now = new Date()) {
  const at = Date.parse(item.published);
  if (!item.url || !item.title || Number.isNaN(at)) return 'invalid';
  if (now - at > MAX_AGE_DAYS * 86400000 || at - now > 86400000) return 'old';
  const text = `${item.title} ${item.description}`;
  if (ABROAD.test(text)) return 'abroad';
  // A subject search names no funder: keep Saudi coverage of health funding only.
  if (type === 'topic') return SAUDI.test(`${text} ${item.outlet}`) && HEALTH_CUE.test(text) && (GRANT_CUE.test(text) || /صندوق|وقف|برنامج|مبادرة/.test(text)) ? '' : 'off-topic';
  if (!fold(text).includes(fold(name))) return 'unnamed';
  // The funder's own name («صندوق الوقف الصحي») must not count as the support or health it is speaking of.
  const rest = clean(text).split(clean(name)).join(' ');
  const restHealthSupport = SUPPORT_CUE.test(rest) && HEALTH_CUE.test(rest);
  if (type === 'csr' || type === 'platform') return restHealthSupport ? '' : 'no-cue';
  return GRANT_CUE.test(rest) || restHealthSupport ? '' : 'no-cue';
}
const relevant = (item, watch, now = new Date()) => !dropReason(item, watch, now);
const DROP_LABELS = { invalid: 'بلا رابط أو تاريخ', old: 'أقدم من 45 يومًا', abroad: 'من خارج المملكة', 'off-topic': 'خارج موضوع التمويل الصحي', unnamed: 'لا يذكر الجهة', 'no-cue': 'يذكر الجهة بلا منحة أو دعم صحي' };

const day = v => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10); };

/** What the radar records for a kept item: a card that says plainly it is press coverage, not the funder's own notice. */
function toOpportunity(item, watch, via = 'news') {
  const where = via === 'x' ? `منشور على X${item.outlet ? ` (@${item.outlet})` : ''}` : `خبر في ${item.outlet || 'وسيلة إعلامية'}`;
  return {
    link: { title: item.title, url: item.url, excerpt: `${item.description} — ${where}، ${day(item.published)}` },
    extra: {
      currentOpen: true, sourceUrl: item.url, opportunityUrl: item.url, windowStatus: 'يحتاج تحقق',
      excerpt: `${item.description} — ${where}، ${day(item.published)}`,
      confidence: `${where} — ليس إعلانًا رسميًا`,
      evidence: `رُصد ${via === 'x' ? 'منشور' : 'خبر'} بتاريخ ${day(item.published)} ${watch.type === 'topic' ? `في بحث «${watch.name}»، عن` : `يذكر «${watch.name}» مع`} ${GRANT_CUE.test(`${item.title} ${item.description}`) ? 'منحة أو باب تقديم' : 'دعم أو برنامج صحي'}. قد يكون فرصة مباشرة أو مدخلًا لشراكة؛ تحقق من موقع الجهة أو حسابها الرسمي قبل الاعتماد.`,
      applicationMethod: 'لم يُعلن رابط تقديم في الخبر؛ افتح المصدر ثم تحقق من موقع الجهة أو حسابها الرسمي.',
    },
    sourceName: watch.type === 'topic' ? `${via === 'x' ? 'على X' : 'في الأخبار'} · جهات وبرامج جديدة` : `${watch.name} · ${via === 'x' ? 'على X' : 'في الأخبار'}`,
  };
}

/** X recent search (needs a bearer token). One request for a group of names. */
function xQuery(watches) {
  const names = watches.map(w => `"${w.name}"`);
  let q = '';
  for (const n of names) { const next = q ? `${q} OR ${n}` : n; if (next.length > 300) break; q = next; }
  return `(${q}) (منحة OR منح OR "باب التقديم" OR "دعم الجمعيات" OR "استقبال طلبات") lang:ar -is:retweet`;
}
function parseX(json) {
  const users = new Map((json?.includes?.users || []).map(u => [u.id, u]));
  return (json?.data || []).map(t => ({ title: clean(t.text).slice(0, 140), url: `https://x.com/${users.get(t.author_id)?.username || 'i/web'}/status/${t.id}`, description: clean(t.text), published: t.created_at, outlet: users.get(t.author_id)?.username || '' }));
}

module.exports = { dropReason, DROP_LABELS, NATIONAL, TOPICS, MAX_AGE_DAYS, PER_RUN, watchList, batch, query, bingUrl, articleUrl, parseRss, relevant, toOpportunity, xQuery, parseX, fold };
