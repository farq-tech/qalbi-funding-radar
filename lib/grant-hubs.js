'use strict';
/**
 * Public pages that collect grant calls from many funders: الروزنامة, جزيل, مرصد المناسب, the circulars of the
 * National Center, Telegram channels and newspapers; and the news feeds of funders themselves. Where to look on each page, and how one round seen in several places becomes one opportunity,
 * follow Saleh Malik's radar (salehmalk/rasd, used with permission). Each item is a lead: the funder's own site
 * decides. A date given only in Hijri is converted (lib/hijri.js) and keeps its own words in `hijri`.
 */
const { normalizeName, latinDigits, isRealDate, canonicalUrl } = require('./core');
const cycles = require('./cycles');
const { convertHijri } = require('./hijri');
const saudiRelay = require('./saudi-relay');

const HUBS = [
  { id: 'hub-roznamah', kind: 'hub-roznamah', name: 'الروزنامة · إعلانات المنح', site: 'موقع الروزنامة', url: 'https://rznamnukhba.org/scholarships' },
  { id: 'hub-jazeel', kind: 'hub-jazeel', name: 'منصة جزيل · المنح', site: 'منصة جزيل', url: 'https://jazeel.net.sa/grants' },
  { id: 'hub-marsad', kind: 'hub-marsad', name: 'مرصد المناسب · دورات المنح', site: 'مرصد المناسب', url: 'https://marsad.almonasib.sa/' },
  { id: 'hub-circulars', kind: 'hub-circulars', name: 'المركز الوطني · التعاميم', site: 'تعاميم المركز الوطني', url: 'https://ncnp.gov.sa/ar/circulars' },
  { id: 'hub-rozevents', kind: 'hub-rozevents', name: 'الروزنامة · الجوائز والمبادرات', site: 'موقع الروزنامة', url: 'https://rznamnukhba.org/events' },
  { id: 'hub-tg-nukhba', kind: 'hub-telegram', name: 'تيليجرام · النخبة لتطوير العمل التنموي', site: 'قناة النخبة في تيليجرام', url: 'https://t.me/s/elitefordevelopment' },
  { id: 'hub-tg-boards', kind: 'hub-telegram', name: 'تيليجرام · المجتمعات المهنية', site: 'قناة المجتمعات المهنية في تيليجرام', url: 'https://t.me/s/boardsa3' },
  { id: 'hub-tg-rajhi', kind: 'hub-telegram', name: 'تيليجرام · مؤسسة سليمان الراجحي الخيرية', site: 'قناة الجهة في تيليجرام', url: 'https://t.me/s/RajhiF', funder: 'مؤسسة سليمان بن عبدالعزيز الراجحي الخيرية', portal: 'https://grants.rf.org.sa' },
  { id: 'hub-press-ahwal', kind: 'hub-press', name: 'صحيفة أحوال', site: 'صحيفة أحوال', url: 'https://ahwal.sa/feed/' },
  { id: 'hub-press-almowaten', kind: 'hub-press', name: 'صحيفة المواطن', site: 'صحيفة المواطن', url: 'https://almowaten.net/feed/' },
  { id: 'hub-press-alwatan', kind: 'hub-press', name: 'صحيفة الوطن', site: 'صحيفة الوطن', url: 'https://www.alwatan.com.sa/rss.xml' },
  { id: 'hub-feed-walmosa', kind: 'hub-feed', name: 'مؤسسة سعد وعبدالعزيز الموسى · الأخبار', site: 'موقع الجهة', url: 'https://walmosa.org/?feed=rss2', funder: 'مؤسسة سعد وعبدالعزيز الموسى', portal: 'https://walmosa.org/almenh/' },
  { id: 'hub-feed-rajhifound', kind: 'hub-feed', name: 'مؤسسة عبدالله الراجحي الخيرية · الأخبار', site: 'موقع الجهة', url: 'https://rajhifoundation.org/feed/', funder: 'مؤسسة عبدالله بن عبدالعزيز الراجحي الخيرية', portal: 'https://next.rajhifoundation.org/' },
  { id: 'hub-feed-juffali', kind: 'hub-feed', name: 'مؤسسة علي الجفالي الخيرية · الأخبار', site: 'موقع الجهة', url: 'https://aljuffali.org.sa/feed/', funder: 'مؤسسة الشيخ علي بن عبدالله الجفالي الخيرية', portal: 'https://sys.aljuffali.org.sa/request' },
  { id: 'hub-feed-misk', kind: 'hub-feed', name: 'مؤسسة مسك · الأخبار', site: 'موقع الجهة', url: 'https://misk.org.sa/feed/', funder: 'مؤسسة محمد بن سلمان (مسك)', portal: '' },
  { id: 'hub-feed-sakhf', kind: 'hub-feed', name: 'مؤسسة صالح عبدالله كامل الإنسانية · الأخبار', site: 'موقع الجهة', url: 'https://sakhf.org/ar/feed/', funder: 'مؤسسة صالح عبدالله كامل الإنسانية', portal: 'https://sakhf.org/ar/' },
  { id: 'hub-feed-talal', kind: 'hub-feed', name: 'مؤسسة طلال الخيرية · الأخبار', site: 'موقع الجهة', url: 'https://talalfoundation.sa/feed/', funder: 'مؤسسة طلال الخيرية', portal: 'https://grants.talalfoundation.sa' },
  { id: 'hub-feed-ghoroos', kind: 'hub-feed', name: 'مؤسسة محمد بن إبراهيم السبيعي وأولاده الخيرية غروس · الأخبار', site: 'موقع الجهة', url: 'https://ghoroos.sa/feed/', funder: 'مؤسسة محمد بن إبراهيم السبيعي وأولاده الخيرية غروس', portal: 'https://fund.ghoroos.sa/' },
  { id: 'hub-feed-kff', kind: 'hub-feed', name: 'مؤسسة الملك فيصل الخيرية · الأخبار', site: 'موقع الجهة', url: 'https://www.kff.com/ar/feed/', funder: 'مؤسسة الملك فيصل الخيرية', portal: '' },
];
/** Announcement pages of single funders, from the same list. The monitor leaves out a site its directory already reads. */
const PAGES = require('./funder-pages.json').map(([id, funder, url, title]) => ({ id, title, kind: 'hub-page', name: funder, site: 'موقع الجهة', url, funder }));
/** The ones the server can reach: a site that answers only inside Saudi Arabia waits for the relay. */
const activeHubs = () => HUBS.filter(h => !saudiRelay.listed(h.url) || saudiRelay.enabled());
const HUB_IDS = new Set([...HUBS, ...PAGES].map(h => h.id));
const hubOf = id => HUBS.find(h => h.id === id) || PAGES.find(h => h.id === id);
/** The funder's own channel, feed or page: what it says is the funder's word. */
const OWN = new Set([...HUBS, ...PAGES].filter(h => h.funder).map(h => h.id));
const isHub = item => HUB_IDS.has(item?.sourceId);
/** Announcement pages other than the funder's own site: what they say never outranks the funder. */
const isAnnouncer = item => (isHub(item) && !OWN.has(item.sourceId)) || item?.sourceId === 'grant-announcements' || item?.sourceId === 'news-watch';

const DETAILS_PER_RUN = 15;
const STALE_DAYS = 45; // a call without a closing date is not listed once it is this old
const DAY = 86400000;
const gap = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const decode = s => String(s ?? '').replace(/&#(\d{2,6});/g, (m, n) => n < 0x110000 ? String.fromCodePoint(n) : m).replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const plain = html => decode(decode(String(html ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
const webUrl = (href, base) => { try { const u = new URL(decode(href).trim(), base); return /^https?:$/.test(u.protocol) ? u.href.slice(0, 500) : ''; } catch { return ''; } };
const sameHost = (url, base) => { try { return new URL(url).hostname.replace(/^www\./, '') === new URL(base).hostname.replace(/^www\./, ''); } catch { return false; } };

// ---- Dates
const MONTH = { يناير: 1, فبراير: 2, مارس: 3, أبريل: 4, ابريل: 4, إبريل: 4, مايو: 5, يونيو: 6, يوليو: 7, أغسطس: 8, اغسطس: 8, سبتمبر: 9, أكتوبر: 10, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12 };
const DATE = new RegExp(`(?<!\\d)(?:(20\\d{2})[-/.](\\d{1,2})[-/.](\\d{1,2})|(\\d{1,2})\\s*[-/.]\\s*(\\d{1,2})\\s*[-/.]\\s*(20\\d{2})|(?:(\\d{1,2})\\s*[-–—]\\s*)?(\\d{1,2})\\s*(${Object.keys(MONTH).join('|')})\\s*[,،]?\\s*(20\\d{2}))(?!\\d)`, 'g');
const day = (y, m, d) => isRealDate(+y, +m, +d) ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
/** Every full Gregorian date in the text, in order; «11–19 نوفمبر 2026» is two dates. */
function datesOf(text) {
  return [...latinDigits(String(text ?? '')).matchAll(DATE)].flatMap(m => m[1] ? [day(m[1], m[2], m[3])] : m[4] ? [day(m[6], m[5], m[4])] : [m[7] ? day(m[10], MONTH[m[9]], m[7]) : '', day(m[10], MONTH[m[9]], m[8])]).filter(Boolean);
}
/** The dates of a text, from its Hijri ones only when it has no Gregorian date; `from` gives the words of a converted day. */
function readDates(text) {
  const stated = datesOf(text);
  if (stated.length) return { dates: stated, from: new Map() };
  const c = convertHijri(text);
  return { dates: datesOf(c.text), from: c.from };
}
const closing = text => { const { dates: [to = ''], from } = readDates(text); return { to, hijri: from.get(to) || '' }; };

// ---- What is not a grant call for an association
const NOT_A_CALL = /(?<![\p{L}])(?:دليل|ادله|تقويم المنح|لقاء|اللقاء|ورشه|ندوه|قايمه محدثه|الجهات المانحه التي|وظيفه|وظايف|المنح الدراسيه|منحه دراسيه|منح دراسيه|المنح التعليميه|ابتعاث|ماجستير|بكالوريوس)(?![\p{L}])/u;
const ABROAD = /(?<![\p{L}])(?:الكويت|الكويتيه|قطر|القطريه|الامارات|الاماراتيه|دبي|ابوظبي|البحرين|الاردن|الاردنيه|مصر|المصريه|فلسطين|لبنان|المغرب|تركيا)(?![\p{L}])/u;
const isCall = title => { const t = normalizeName(title); return !NOT_A_CALL.test(t) && !(ABROAD.test(t) && !/سعودي/.test(t)); };
const LEAD_IN = /^(?:تعلن|يعلن|اعلنت|اعلن|يسر|متاح الان التقديم علي|بشري ساره)\s+/;
const FUNDER_END = /\s+(?:عن|بدء|الاعلان|موعد|فتح|دعوه|اطلاق|استقبال|لدعم|تعلن|يعلن|تستقبل|يستقبل|تدعو|يدعو|تطلق|يطلق)(?=\s|$)/;
/** The funder's name as the headline writes it, or as the log of rounds already knows it. */
function funderIn(title, url) {
  // Cut in the original spelling: both strings split into the same words once vowel marks and quotes are gone.
  const words = String(title).replace(/[ً-ٰٟۖ-ۭـ]/g, '').replace(/[\p{P}\p{S}]+/gu, ' ').trim().split(/\s+/);
  let folded = words.map(normalizeName).join(' '), from = 0;
  const lead = folded.match(LEAD_IN);
  if (lead) { from = lead[0].trim().split(' ').length; folded = folded.slice(lead[0].length); }
  const end = folded.search(FUNDER_END);
  const name = end > 0 ? words.slice(from, from + folded.slice(0, end).split(' ').length).join(' ') : '';
  const known = cycles.funderOf(name || String(title), url);
  return (name ? known : known.length < 60 ? known : '').slice(0, 100);
}

// ---- الروزنامة
function parseRoznamah(html, base = HUBS[0].url) {
  return String(html).split(/<div class="block_actitvit">/).slice(1).flatMap(card => {
    const link = card.match(/<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    const url = link && webUrl(link[1], base), title = link && plain(link[2]);
    if (!url || !title || !sameHost(url, base)) return [];
    return [{ url, title: title.slice(0, 220), closed: /منتهي/.test(plain(card.match(/<label class="finishid_label[^"]*"[^>]*>([\s\S]*?)<\/label>/)?.[1])), call: isCall(title) }];
  });
}
function roznamahDetail(html, item) {
  const field = name => plain(String(html).match(new RegExp(`${name}\\s*</span>\\s*<strong>([\\s\\S]*?)</strong>`))?.[1]);
  const [from = ''] = readDates(field('تاريخ بداية المنحة')).dates, { to, hijri } = closing(field('تاريخ نهاية المنحة'));
  const body = String(html).split(/<h3[^>]*>/).slice(1).map(part => part.split(/<div class="d-flex flex-wrap border-top/)[0]).find(part => plain(part.split('</h3>')[0]) === item.title) || '';
  const button = [...String(html).matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].find(m => /رابط التسجيل/.test(plain(m[2])));
  const applyUrl = button && !sameHost(webUrl(button[1], item.url), item.url) ? webUrl(button[1], item.url) : '';
  const text = plain(body.split('</h3>').slice(1).join(' ')).slice(0, 1500), region = field('المنطقة');
  return round({ ...item, from, to, hijri, applyUrl, text, region: /لا يوجد/.test(region) ? '' : region, funder: funderIn(item.title, applyUrl) });
}

// ---- جزيل
function parseJazeel(html, base = HUBS[1].url) {
  return String(html).split(/<a\b(?=[^>]*class="grant-card")/).slice(1).flatMap(card => {
    const href = card.match(/href="([^"]+)"/)?.[1], url = href && webUrl(href, base);
    const part = (name, tag) => plain(card.match(new RegExp(`<${tag}[^>]*class="[^"]*${name}[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]);
    const title = part('grant-card-title', 'h3'), funder = plain(card.match(/class="grant-card-donor-name"[^>]*>([^<]*)/)?.[1]);
    if (!url || !title || !sameHost(url, base)) return [];
    const status = plain(card.match(/class="grant-status[^"]*"[^>]*>([\s\S]*?)<\/(?:span|div)>/)?.[1]);
    return [{ url, title: title.slice(0, 220), funder, closed: /مغلق/.test(status), open: /مفتوح/.test(status), onSite: /internal=true/.test(url), call: isCall(title) }];
  });
}
function jazeelDetail(html, item) {
  const text = plain(html);
  const { to, hijri } = closing(text.match(/آخر موعد\s*:?\s*([\d٠-٩/.\- ]{8,14})/)?.[1]);
  const amount = latinDigits(text).match(/حجم المنحة\s*:?\s*([\d,.]+)/)?.[1]?.replace(/[,.]$/, '') || '';
  const about = plain(String(html).match(/class="gd-about-text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]).slice(0, 1500);
  const apply = [...String(html).matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].find(m => /تقدم عبر جزيل|موقع المنحة/.test(plain(m[2])));
  const regions = Number(latinDigits(text).match(/(\d{1,2})\s*منطقة/)?.[1]) || 0;
  const region = regions === 13 ? 'جميع المناطق' : '';
  return round({ ...item, from: '', to, hijri, amount: amount && `${Number(amount.replace(/,/g, '')).toLocaleString('en-US')} ريال`, applyUrl: apply ? webUrl(apply[1], item.url) : '', text: `${about}${regions && regions < 13 ? ` · تشمل ${regions} مناطق؛ راجع القائمة في المصدر` : ''}`, region });
}

// ---- مرصد المناسب: the page carries its records as JSON in an attribute.
function parseMarsad(html, base = HUBS[2].url) {
  const raw = String(html).match(/\bdata-page=(["'])([\s\S]*?)\1/)?.[2];
  let list; try { list = JSON.parse(decode(raw)).props.observatory.recent; } catch { return []; }
  return (Array.isArray(list) ? list : []).flatMap(r => {
    const text = plain(r?.text), funder = plain(r?.funder);
    if (!text || !r.id || !/^20\d{2}-\d{2}-\d{2}$/.test(r.date || '')) return [];
    const period = text.match(/الفترة:\s*([\s\S]*?)(?=\.\s*(?:المسارات|الفئات|المناطق):|$)/)?.[1] || '';
    // «تحديث البيانات 1–10 نوفمبر؛ استقبال 11–19 نوفمبر»: only the second period takes applications.
    const { dates, from: words } = readDates(period.includes('استقبال') ? period.slice(period.lastIndexOf('استقبال')) : period);
    const [from, to] = dates.length === 2 && dates[0] <= dates[1] ? dates : ['', ''];
    const headline = text.split(/\.\s*الفترة:/)[0].split(' — ').slice(1).join(' — ') || `${funder} · ${plain(r.category)}`;
    const named = text.match(/المناطق:\s*([^.]*)/)?.[1]?.trim() || '';
    return [{ url: `${base}#${encodeURIComponent(r.id)}`, title: headline.slice(0, 220), funder, from, to, hijri: words.get(to) || '', publishedOn: r.date, applyUrl: r.url ? webUrl(r.url, base) : '', text: text.slice(0, 1500),
      region: text.length >= 300 ? '' : named, // the site cuts the record at 300 letters, and a cut list of regions misleads
      closed: false, call: isCall(headline) && !/متوقع/.test(`${r.category} ${headline}`) }];
  });
}

// ---- تعاميم المركز الوطني: the date is inside the PDF.
const CIRCULAR = /جايزه|منح|دعم مالي|تمويل|فتح باب|الترشيح|الترشح|مسابقه|مبادره|حاضنه/;
function parseCirculars(html, base = HUBS[3].url) {
  return String(html).split(/<article\b(?=[^>]*dga-kc__card)/).slice(1).flatMap(part => {
    const card = part.split('</article>')[0], links = [...card.matchAll(/href="([^"]+)"/g)].map(m => webUrl(m[1], base));
    const full = plain(card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1]), title = full.replace(/^تعميم\s*[-–]?\s*/, '');
    const url = links.find(u => /\/circulars\//.test(u)), pdf = links.find(u => /\.pdf$/i.test(u.split('?')[0]));
    if (!url || !title) return [];
    const [publishedOn = ''] = datesOf(plain(card.match(/class="dga-kc__date"[^>]*>([\s\S]*?)<\/(?:span|div|time|p)>/)?.[1]));
    return [{ url, title: title.slice(0, 220), pdf: pdf || '', publishedOn, funder: /^جائزة/.test(title) ? title.slice(0, 100) : 'المركز الوطني لتنمية القطاع غير الربحي', closed: false,
      call: CIRCULAR.test(normalizeName(title)) && !/استبيان|تفاعل|ضوابط|الالتزام|حملة|حملات/.test(title) && isCall(title) }];
  });
}
/** PDF text stores «الأ», «الإ» and «الم» with their letters swapped; put them back so the words can be read. */
const unswap = text => String(text).replace(/(^|[^\p{L}]|[وفبل])ا([أإآا])ل/gmu, '$1ال$2').replace(/(^|[^\p{L}]|[وفب])امل(?=\p{L})/gmu, '$1الم');
function circularDetail(text, item) {
  const clean = unswap(text).replace(/\s+/g, ' ').trim();
  const cue = clean.search(/الموعد\s*النهائي|آخر\s*(?:يوم|موعد)|حتى\s*(?:يوم|تاريخ)|ينتهي\s*(?:التقديم|الترش)/);
  const { to, hijri } = closing(cue < 0 ? '' : clean.slice(cue, cue + 110));
  const link = [...clean.matchAll(/(?:https?:\/\/|www\.)[\w.\-/%]+|(?<![@\w.])(?:[\w-]+\.)+(?:sa|org|com)(?:\/[\w.\-/%]*)?/g)].map(m => m[0].replace(/[.\-]+$/, '')).map(u => webUrl(/^http/.test(u) ? u : `https://${u}`)).find(u => u && !/ncnp\.gov\.sa/.test(u)) || '';
  return round({ ...item, from: '', to, hijri, applyUrl: link, text: '', region: '' });
}
const PDF_HOSTS = new Set(['ncnp.gov.sa', 'www.ncnp.gov.sa', 'storage.googleapis.com']);
const canReadPdf = url => { try { const u = new URL(url); return u.protocol === 'https:' && PDF_HOSTS.has(u.hostname); } catch { return false; } };
async function pdfText(bytes) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false });
  try { return (await extractText(doc, { mergePages: true })).text || ''; } finally { await doc.destroy?.(); }
}

// ---- Running text: a post, an article, a feed item
const APPLYING = /استقبال|تقديم|التقدم|التسجيل|المشاركات|الترشح|الترشيح|فتر[ةه] المنح|آخر موعد|الموعد النهائي|يغلق|إغلاق/;
const PREPARING = /تحديث (?:ال)?بيانات|تسجيل (?:ال)?(?:جهات|جمعيات)|استكمال (?:ال)?تسجيل/;
const LAST = /(?:آخر موعد|الموعد النهائي|[يت]نتهي|نهاية|إغلاق|[يت]غلق|حتى|إلى|لغاية)[^.؛\n]{0,45}$/, FIRST = /(?:[يت]بدأ|بداية|بدء|ابتداء|اعتبار|من|يفتح|انطلاق)[^.؛\n]{0,45}$/;
/** The application period, read only from sentences that speak of applying. A date of anything else is left out. */
function applyWindow(text) {
  const stated = statedWindow(text);
  if (stated.to) return stated;
  const c = convertHijri(text), read = c.from.size ? statedWindow(c.text) : stated;
  return read.to ? { ...read, hijri: c.from.get(read.to) || '' } : stated;
}
function statedWindow(text) {
  let prepared = null;
  for (const sentence of latinDigits(String(text || '')).split(/(?<!\d)[.؛!\n]|[.؛!\n](?!\d)/)) {
    if (!APPLYING.test(sentence)) continue;
    const dates = datesOf(sentence); let found = null;
    if (dates.length === 2 && dates[0] <= dates[1]) found = { from: dates[0], to: dates[1] };
    else if (dates.length === 1) {
      const before = sentence.slice(0, sentence.search(new RegExp(DATE.source)));
      found = LAST.test(before) ? { from: '', to: dates[0] } : FIRST.test(before) ? { from: dates[0], to: '' } : null;
    }
    if (found && !PREPARING.test(sentence)) return found;
    prepared = prepared || found;
  }
  return prepared || { from: '', to: '' };
}
const OPENS = /(?<![\p{L}])(?:ال|ب|و)?(?:استقبال|فتح|تفتح|بدء|اطلاق|تطلق|يطلق|موعد|مواعيد|فتره|تمديد|التسجيل في|تقديم)\s(?:\S+\s){0,6}?(?:ال|لل|ل)?(?:طلبات|منح|منحه|تقديم|دعم|مشاريع|مساعدات|بوابه|ترشح|ترشيح|ترشيحات|مشاركات|جايزه)(?![\p{L}])/u;
const REPORT = /(?<![\p{L}])(?:لحضور|امسيه|توقيع|وقع|وقعت|توقع|يكرم|تكرم|تكريم|تتوج|اختتام|يختتم|تختتم|شاركت|تشارك|تدشين|دشن|حصول|حصلت|تقرير|زياره|يزور|تهني|مجلس الامناء|مناقشه|تاهيل الشباب|دوره تدريبيه|برنامج تدريبي|معسكر)(?![\p{L}])/u;
/** Does a headline open an application, rather than report that something took place? */
const opensCall = title => { const t = normalizeName(title); return OPENS.test(t) && !REPORT.test(t) && isCall(title); };
const riyadhDay = value => { const t = Date.parse(value || ''); return Number.isFinite(t) ? new Date(t + 3 * 3600000).toISOString().slice(0, 10) : ''; };

// ---- الروزنامة: awards and initiatives among its events
const EVENT = /جايزه|مسابقه|منح|دعم|تمويل|مبادره|حاضنه|مسرعه|استقبال|احتضان/, NOT_EVENT = /دبلوم|دوره|ورشه|برنامج تدريبي|محاضره|لقاء|ندوه|ملتقي|تقارير المنح|كتابه المنح|اداره المنح|رخصه|شهاده|خدمه الاقفال/;
const parseRozEvents = (html, base) => parseRoznamah(html, base).map(i => { const t = normalizeName(i.title); return { ...i, call: i.call && EVENT.test(t) && !NOT_EVENT.test(t) }; });
const rozEventDetail = (html, item) => roznamahDetail(String(html).replace(/تاريخ (بداية|نهاية) الفعالية/g, 'تاريخ $1 المنحة'), item);

// ---- Telegram: the public preview page of a channel
const APPLY_LINK = /forms\.gle|docs\.google\.com\/forms|\.sa(?:\/|$)/;
function parseTelegram(html, base, source = {}) {
  return String(html).split(/<div class="tgme_widget_message_wrap/).slice(1).flatMap(part => {
    const id = part.match(/data-post="([\w]+\/\d+)"/)?.[1], publishedOn = riyadhDay(part.match(/<time[^>]*datetime="([^"]+)"/)?.[1]);
    if (!id || !publishedOn) return [];
    const block = name => part.match(new RegExp(`class="${name}[^"]*"[^>]*>([\\s\\S]*?)</div>`))?.[1] || '';
    const raw = block('tgme_widget_message_text');
    // Hashtags inside a sentence are names («#الراجحي_الخيرية»), so they stay as words.
    const words = html => plain(html).replace(/(?:\s*#\S+)+\s*$/, '').replace(/https?:\/\/\S+|\b(?:x|t|youtu|forms)\.\S+/g, ' ').replace(/#(\S+)/g, (_, w) => w.replace(/_/g, ' ')).replace(/[*\p{Extended_Pictographic}\uFE0F]/gu, ' ').replace(/^(?:\s*(?:الروزنامة|المنح|منح|إعلان|اعلان|مبادرة|جهة مانحة|خبر|أخبار)\s*\|)+/, '').replace(/\s+/g, ' ').trim();
    const text = [words(raw), words(block('link_preview_description'))].sort((a, b) => b.length - a.length)[0];
    const said = text.match(/(?:(?:مؤسسة|وقف|أوقاف|صندوق|هيئة|شركة|جمعية|بنك)\s(?:\S+\s){1,7}?)?(?:ت|ي|أ)ُ?(?:علن|علنت|دعو|سر|سرّ)\s.+/)?.[0] || text;
    const title = said.length <= 170 ? said : `${said.slice(0, 170).replace(/\s+\S*$/, '')}…`;
    const links = [...raw.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(m => webUrl(m[1])).filter(Boolean);
    const applyUrl = links.find(u => APPLY_LINK.test(u.split('?')[0])) || source.portal || '';
    return [{ url: `https://t.me/${id}`, title, text: text.slice(0, 1500), publishedOn, ...applyWindow(text), applyUrl, region: '', closed: false, funder: source.funder || funderIn(title, applyUrl), call: title.length >= 18 && opensCall(title) }];
  });
}

// ---- RSS: a funder's own news, and newspapers
function feedItems(xml) {
  const field = (item, tag) => (item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return String(xml).split(/<item[\s>]/).slice(1).map(part => part.split('</item>')[0]).map(i => ({ title: plain(decode(field(i, 'title'))), url: webUrl(plain(field(i, 'link'))), brief: plain(decode(field(i, 'description'))), text: plain(decode(field(i, 'content:encoded'))), publishedOn: riyadhDay(field(i, 'pubDate')) })).filter(i => i.title && i.url);
}
function parseFeed(xml, base, source = {}) {
  return feedItems(xml).map(i => { const text = (i.text.length > i.brief.length ? i.text : i.brief).slice(0, 4000);
    return { url: i.url, title: i.title.slice(0, 220), publishedOn: i.publishedOn, ...applyWindow(`${i.title}. ${text}`), text: text.slice(0, 1500), applyUrl: source.portal || '', region: '', funder: source.funder || '', closed: !i.publishedOn, call: opensCall(i.title) }; });
}
const FOR_NGOS = /جمعيه|جمعيات|غير الربحي|غير ربحي|القطاع الثالث|الموسسات الاهليه|العمل الاهلي|العمل الخيري|العمل الاجتماعي|التطوع|الاوقاف/;
const PRESS_OPENS = /فتح|تفتح|بدء|تبدا|يبدا|اطلاق|تطلق|يطلق|استقبال|تستقبل|تقديم|التسجيل|الترشح|الترشيح|تخصص|دعوه|تدعو|يدعو/, PRESS_WHAT = /منح|دعم|تمويل|جايزه|مبادره|مسابقه|حاضنه|مسرعه|خدمات مجان/;
function parsePress(xml, base) {
  return feedItems(xml).map(i => { const t = normalizeName(`${i.title} ${i.brief}`);
    return { url: i.url, title: i.title.slice(0, 220), text: i.brief.slice(0, 600), publishedOn: i.publishedOn, closed: false, call: sameHost(i.url, base) && FOR_NGOS.test(t) && PRESS_OPENS.test(t) && PRESS_WHAT.test(t) && isCall(i.title) && !REPORT.test(normalizeName(i.title)) }; });
}
/** A newspaper's item counts only when the article gives a closing date; the rest is news. */
function pressDetail(html, item) {
  const ld = [...String(html).matchAll(/"articleBody"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map(m => { try { return plain(JSON.parse(`"${m[1].replace(/[\n\r\t]/g, ' ')}"`)); } catch { return ''; } });
  const body = [...ld, plain(String(html).match(/<article\b[\s\S]*?<\/article>/)?.[0])].sort((a, b) => b.length - a.length)[0] || '';
  const dates = applyWindow(`${item.title}. ${item.text}. ${body}`), host = item.url;
  const applyUrl = [...body.matchAll(/https?:\/\/[\w.\-/%]+/g)].map(m => webUrl(m[0].replace(/[.\-]+$/, ''))).find(u => u && !sameHost(u, host) && /\.sa(?:\/|$)/.test(u)) || '';
  return { ...item, ...dates, applyUrl, region: '', funder: funderIn(item.title, applyUrl), dropped: !dates.to };
}

// ---- A funder's own page: its headlines, and a sentence on the page itself that gives a closing date
function parsePage(html, base, source = {}) {
  const page = String(html).replace(/<!--[\s\S]*?-->|<(script|style|svg|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ');
  if (plain(page).length < 200) return []; // drawn by scripts: nothing to read, and the source says so
  const found = new Map(), add = (href, title) => { const url = webUrl(href, base).split('#')[0]; if (url && title.length >= 18 && title.length <= 220 && sameHost(url, base) && canonicalUrl(url) !== canonicalUrl(base) && !found.has(url)) found.set(url, title); };
  for (const m of page.matchAll(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)) {
    // The link is in the heading, around it, or the first one after it in the card («اقرأ المزيد»).
    const before = page.slice(Math.max(0, m.index - 300), m.index), open = before.lastIndexOf('<a ') > before.lastIndexOf('</a>') ? before.slice(before.lastIndexOf('<a ')) : '';
    const after = page.slice(m.index + m[0].length, m.index + m[0].length + 900).split(/<h[2-6]\b/)[0];
    const href = [m[2], open, after].map(part => part.match(/<a\b[^>]*href="([^"#][^"]*)"/)?.[1]).find(Boolean);
    if (href) add(href, plain(m[2]));
  }
  for (const m of page.matchAll(/<a\b[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) add(m[1], plain(m[2]));
  const list = [...found].map(([url, title]) => ({ url, title, article: true, funder: source.funder, closed: false, call: opensCall(title) }));
  const own = plain(page).match(/[^.؛!\n]{0,160}(?:استقبال طلبات|فتح باب التقديم|باب التقديم|بدء التقديم|فترة التقديم|موعد التقديم|التقديم متاح|استقبال المشاريع)[^.؛!\n]{0,220}/g) || [];
  const dated = own.map(text => ({ text: text.trim(), ...applyWindow(text) })).find(i => i.to);
  if (dated) list.push({ url: base, title: source.title || `${source.funder}: ${dated.text}`.slice(0, 170), ...dated, funder: source.funder, region: '', applyUrl: '', closed: false, call: isCall(source.title || dated.text) });
  return list.length ? list : [{ url: base, title: '', closed: false, call: false }];
}
function pageDetail(html, item) {
  if (!item.article) return item;
  const page = String(html).replace(/<(script|style|svg|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' '), text = plain(page.match(/<article\b[\s\S]*?<\/article>/)?.[0] || page), at = text.indexOf(item.title);
  const body = (at >= 0 ? text.slice(at + item.title.length) : text).split(/أخبار أخرى|أخبار ذات صلة|مقالات ذات صلة|مواضيع ذات صلة|المقال السابق/)[0].trim().slice(0, 4000);
  const dates = applyWindow(`${item.title}. ${body}`), stamp = String(html).match(/article:published_time"[^>]*content="([^"]+)"|"datePublished"\s*:\s*"([^"]+)"/);
  const publishedOn = riyadhDay(stamp?.[1] || stamp?.[2]) || datesOf(text.slice(Math.max(0, at), Math.max(0, at) + 600)).find(d => d <= riyadhDay(Date.now())) || '';
  return { ...item, ...dates, publishedOn, text: body.slice(0, 1500), applyUrl: '', region: '', dropped: !dates.to && !publishedOn }; // no date at all: it may be years old
}

const round = r => r.from && r.to && r.from > r.to ? { ...r, from: '', to: '' } : r;
const PARSERS = { 'hub-roznamah': [parseRoznamah, roznamahDetail], 'hub-jazeel': [parseJazeel, jazeelDetail], 'hub-marsad': [parseMarsad, null], 'hub-circulars': [parseCirculars, null],
  'hub-rozevents': [parseRozEvents, rozEventDetail], 'hub-telegram': [parseTelegram, null], 'hub-feed': [parseFeed, null], 'hub-press': [parsePress, pressDetail], 'hub-page': [parsePage, pageDetail] };

/** «للعام 2022»: an archive headline, not worth opening. */
const longPast = (title, today) => { const years = (latinDigits(title).match(/(?<!\d)20\d{2}(?!\d)/g) || []).map(Number); return years.length > 0 && Math.max(...years) < Number(today.slice(0, 4)) - 1; };

/**
 * Reads one page and the details of its current calls. `known` is what earlier runs read from circulars: a PDF does
 * not change, so it is read once. Returns {calls, closed, listed, failed, known}; throws when the list shows no card.
 */
async function readHub(source, { fetchPage, fetchBytes, known = {}, today }) {
  const [parse, detail] = PARSERS[source.kind];
  const list = parse((await fetchPage(source.url)).html, source.url, hubOf(source.id));
  if (!list.length) throw new Error('لم تظهر إعلانات في الصفحة؛ قد يكون تصميمها تغيّر.');
  const fresh = i => !i.publishedOn || gap(i.publishedOn, today) <= STALE_DAYS;
  const calls = [], seen = {}; let failed = 0, lastError = null, reads = 0;
  for (const item of list.filter(i => i.call && !i.closed && !longPast(i.title, today))) {
    let full = item;
    try {
      if (detail) { if (reads++ >= DETAILS_PER_RUN) break; full = detail((await fetchPage(item.url)).html, item); }
      else if (source.kind === 'hub-circulars') {
        const old = known[item.url];
        if (old && (old.to || 'hijri' in old)) full = { ...item, from: '', to: old.to, hijri: old.hijri || '', applyUrl: old.applyUrl, text: '', region: '' };
        else if (item.pdf && canReadPdf(item.pdf) && gap(item.publishedOn || today, today) <= 180) { if (reads++ >= DETAILS_PER_RUN) break; full = circularDetail(await pdfText(await fetchBytes(item.pdf)), item); }
        else full = circularDetail('', item);
        seen[item.url] = { to: full.to, hijri: full.hijri || '', applyUrl: full.applyUrl };
      }
    } catch (error) { failed++; lastError = error; continue; } // one bad page is read again next time
    if (full.dropped) continue;
    if (full.to ? full.to >= today : fresh(full)) calls.push(full); else if (full.to) item.closed = true;
  }
  if (failed && !calls.length && !Object.keys(seen).length) throw lastError;
  return { calls, closed: list.filter(i => i.closed).map(i => i.url), listed: list.length, failed, known: seen };
}

/** What the monitor stores for one call. */
function toOpportunity(call, source) {
  const site = hubOf(source.id)?.site || source.name;
  const period = call.to ? `${call.from ? `يفتح في ${call.from} و` : ''}يغلق في ${call.to} بحسب الإعلان` : 'لا يذكر الإعلان موعد إغلاق';
  const excerpt = String(call.text || '').slice(0, 500);
  return {
    name: call.funder || source.name,
    link: { title: `${call.title}${call.to ? ` · تغلق ${call.to}` : ''}`, url: call.url, excerpt },
    extra: {
      currentOpen: true, noDeadline: !call.to, deadline: call.to || null, deadlineHijri: call.to && call.hijri || null, openingDate: call.from || null, publishedOn: call.publishedOn || call.from || null,
      opportunityUrl: call.url, sourceUrl: call.url, applicationUrl: call.applyUrl || null, excerpt, amount: call.amount || null, region: call.region || null,
      // جزيل itself takes the application, so its «مفتوحة» is the state of the window, not a report about it.
      windowStatus: call.open && call.onSite ? 'مفتوح' : 'يحتاج تحقق',
      applicationMethod: call.onSite ? 'التقديم عبر منصة جزيل بحساب الجمعية.' : call.applyUrl ? 'التقديم عبر رابط الجهة في الإعلان؛ تحقق من الموعد في موقعها أو بوابتها.' : 'لا رابط تقديم في الإعلان؛ راجع موقع الجهة.',
      confidence: `إعلان منشور في ${site}`, evidence: OWN.has(source.id) ? `${period} المنشور في ${site}.` : `${period}؛ لم تؤكده الجهة بعد.`,
    },
  };
}

// ---- One round, several places
const SHARED_LINK = /(?:^|\.)(?:jazeel\.net\.sa|rznamnukhba\.org|ncnp\.gov\.sa|saom\.sa|ehsan\.sa)$/;
const linkKey = item => { const key = cycles.siteKey(item.applicationUrl || ''); return key && !SHARED_LINK.test(key) ? key : ''; };
const WORDLESS = new Set('عن علي من في الي مع او عبر بين التي الذي موعد بدء باب فتح تعلن يعلن اعلنت اعلن الاعلان اعلان يسر استقبال تستقبل يستقبل طلب طلبات تقديم التقديم للتقديم منح المنح منحه المنحه للمنح لمنح فتره الفتره للفتره لفتره الاولي الاول الثانيه الثاني الثالثه دوره الدوره للدوره عام العام لعام للعام الخاصه المالي ميلادي م ه بوابه البوابه بوابتها منصه المنصه الجمعيات الجهات للجمعيات للجهات الاهليه الخيريه الوقفيه مؤسسه وقف اوقاف برنامج مشاريع المشاريع تغلق جديد الجديد'.split(' ').map(normalizeName));
const topic = item => new Set(normalizeName(String(item.title || '').replace(/ · تغلق .*$/, '')).split(' ').filter(w => w.length > 2 && !/\d/.test(w) && !WORDLESS.has(w) && !normalizeName(item.sourceName).split(' ').includes(w)));
const sameFunder = (a, b) => Math.max(cycles.nameMatch(a.sourceName, b.sourceName), cycles.nameMatch(b.sourceName, a.sourceName)) >= 3 || Boolean(linkKey(a) && linkKey(a) === linkKey(b));
/**
 * Are these the same round? The funder agrees (by name, or by the address the application goes to) and the closing
 * dates are within ten days. A programme named in one and not the other, or two different programmes, need more: a
 * missed merge shows a card twice, a wrong one hides an opportunity.
 */
function sameRound(a, b) {
  if (a.sourceId === b.sourceId || !(isAnnouncer(a) || isAnnouncer(b)) || a.summary || b.summary || [a, b].some(x => /دليل خدمات/.test(String(x.confidence || '')))) return false;
  if (!sameFunder(a, b)) return false;
  const x = topic(a), y = topic(b), shared = [...x].some(w => y.has(w));
  if (a.deadline && b.deadline) {
    if (gap(a.deadline, b.deadline) > 10) return false;
    const sameEnd = a.deadline === b.deadline, link = canonicalUrl(a.applicationUrl || '');
    if (shared || (!x.size && !y.size)) return true;
    if (!x.size || !y.size) return sameEnd || Boolean(link && link === canonicalUrl(b.applicationUrl || ''));
    return sameEnd && Boolean(a.openingDate) && a.openingDate === b.openingDate;
  }
  // Only one states a closing date: the other was published in the week the round opened.
  if (!a.deadline && !b.deadline) return false;
  const start = i => i.openingDate || i.publishedOn, [known, other] = a.deadline ? [a, b] : [b, a];
  // A channel's post often says «تعلن المؤسسة…» with no date: it speaks of the round it was posted in, or just before.
  if (/^hub-tg-/.test(other.sourceId || '') && other.publishedOn && start(known) && (!y.size || !x.size || shared)) return other.publishedOn <= known.deadline && Date.parse(other.publishedOn) >= Date.parse(start(known)) - 15 * DAY;
  return Boolean(start(a) && start(b) && gap(start(a), start(b)) <= 7 && (shared || (!x.size && !y.size)));
}
/**
 * One card per round. The card that was seen first (or that the team works on) stays, so links, tasks and alerts keep
 * pointing at it. The funder's own date wins; when only announcements disagree, the nearest date still ahead is
 * shown with a note. Two cards the team works on are never joined.
 */
function mergeRounds(items, { tracked = new Set(), today }) {
  const groups = [], live = i => i.deadline ? i.deadline >= today : i.windowStatus !== 'مغلق';
  const order = [...items].sort((a, b) => tracked.has(String(b.id)) - tracked.has(String(a.id)) || String(a.firstSeen || '').localeCompare(String(b.firstSeen || '')));
  for (const item of order) {
    const g = groups.find(g => sameRound(g[0], item) && !g.some(x => x.sourceId === item.sourceId) && !(tracked.has(String(item.id)) && tracked.has(String(g[0].id))));
    if (g) g.push(item); else groups.push([item]);
  }
  const merged = new Map(groups.map(g => [g[0], g.length === 1 ? g[0] : joined(g, live, today)]));
  return items.filter(i => merged.has(i)).map(i => merged.get(i));
}
function joined(all, live, today) {
  // A date converted from Hijri can be a day off: the same date stated in Gregorian by another source takes its place.
  const group = all.map(i => { const said = i.deadlineHijri && all.find(o => o.deadline && !o.deadlineHijri && gap(o.deadline, i.deadline) <= 1); return said ? { ...i, deadline: said.deadline, deadlineHijri: null, deadlineBasis: said.deadlineBasis } : i; });
  const [base] = group, official = group.filter(i => !isAnnouncer(i));
  const dated = group.filter(i => i.deadline), own = official.filter(i => i.deadline);
  const pool = own.length ? own : dated, ahead = pool.filter(live).sort((a, b) => a.deadline.localeCompare(b.deadline));
  const from = ahead[0] || pool.sort((a, b) => b.deadline.localeCompare(a.deadline))[0] || base;
  const first = key => [...official, from, ...group].map(i => i[key]).find(Boolean) || null;
  const ends = [...new Set(dated.map(i => i.deadline))].sort();
  const stated = official.find(i => i.windowStatus && i.windowStatus !== 'يحتاج تحقق' && live(i))?.windowStatus;
  const windowStatus = from.deadline && from.deadline < today ? 'مغلق' : stated || (group.some(i => i.windowStatus === 'مفتوح' && live(i)) ? 'مفتوح' : 'يحتاج تحقق');
  const title = from.deadline ? String(base.title).replace(/ · تغلق 20\d{2}-\d{2}-\d{2}$/, ` · تغلق ${from.deadline}`) : base.title;
  return { ...base, title, windowStatus, deadline: from.deadline || null, openingDate: from.openingDate || first('openingDate'), applicationUrl: first('applicationUrl'), applicationMethod: (official[0] || group.find(i => i.applicationUrl) || base).applicationMethod,
    excerpt: group.map(i => String(i.excerpt || '')).sort((a, b) => b.length - a.length)[0], amount: first('amount'), region: first('region'),
    deadlineBasis: from.deadlineBasis, deadlineHijri: from.deadline && from.deadlineHijri || null, deadlineNote: from.deadline ? null : base.deadlineNote, confirmedByFunder: own.length > 0,
    sourceConflict: ends.length > 1 ? `اختلفت المصادر في موعد الإغلاق: ${ends.join('، ')}. ${own.length ? 'المعروض موعد الجهة نفسها.' : 'المعروض أقرب موعد لم يمضِ؛ تحقق منه لدى الجهة.'}` : null,
    lastSeen: group.map(i => i.lastSeen).filter(Boolean).sort().at(-1) || base.lastSeen,
    listings: group.map(i => ({ sourceId: i.sourceId, site: siteName(i), url: i.opportunityUrl || i.sourceUrl, deadline: i.deadline || null })) };
}
const siteName = i => hubOf(i.sourceId)?.site || (i.sourceId === 'grant-announcements' ? 'موقع المناسب' : i.sourceId === 'news-watch' ? 'الأخبار' : i.sourceName);

/** An undated call that no one can still be expected to find open. */
const isStale = (item, today) => isHub(item) && !item.deadline && item.windowStatus !== 'مفتوح' && Boolean(item.publishedOn) && gap(item.publishedOn, today) > STALE_DAYS;

/** A post without a date about a round the log already knows takes its dates, so it closes with it. */
function withKnownRound(item, rounds) {
  if (!isHub(item) || item.deadline || !item.publishedOn || item.windowStatus === 'مفتوح') return item;
  const r = rounds.find(r => r.to >= item.publishedOn && Date.parse(item.publishedOn) >= Date.parse(r.from) - 15 * DAY && Math.max(cycles.nameMatch(r.funder, item.sourceName), cycles.nameMatch(item.sourceName, r.funder)) >= 3);
  return r ? { ...item, deadline: r.to, openingDate: r.from, deadlineNote: null, applicationUrl: item.applicationUrl || r.url || null } : item;
}

module.exports = { activeHubs, PAGES, parsePage, pageDetail, withKnownRound, isStale, applyWindow, parseTelegram, parseFeed, parsePress, pressDetail, parseRozEvents, HUBS, isHub, isAnnouncer, siteName, datesOf, funderIn, parseRoznamah, roznamahDetail, parseJazeel, jazeelDetail, parseMarsad, parseCirculars, circularDetail, pdfText, readHub, toOpportunity, sameRound, mergeRounds };
