const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { readDonors: loadDonors } = require('./lib/donors');
const { createFetcher, retryAfterMs, readBody } = require('./lib/fetcher');
const { canonicalUrl, normalizeName, isRealDate, isPastDeadline, latinDigits, riyadhDate } = require('./lib/core');
const log = require('./lib/log');
const { store } = require('./lib/store');
const directory = require('./lib/directory');
const siteStudy = require('./lib/site-study');
const newsWatch = require('./lib/news-watch');
const cycles = require('./lib/cycles');
const hubs = require('./lib/grant-hubs');
const { convertHijri, MONTH_NAME } = require('./lib/hijri');
const saudiRelay = require('./lib/saudi-relay');
const { plainError } = require('./lib/plain-error');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '.monitor-data');
const STATE_FILE = path.join(DATA_DIR, 'opportunity-monitor.json');
const SOURCE_HISTORY_LIMIT = 20;
const RETRY_DELAYS_MIN = [30, 120, 360];

function readDonors() { return loadDonors(DATA_DIR); }
// The team's workspace, read-only here (custom donors, tracked opportunities). An unreadable one counts as empty.
// The workspace is kept in two documents (the directory apart); the monitor reads them merged.
async function readWorkspace() { const parse=raw=>{if(raw===null)return {};try{return JSON.parse(raw)||{};}catch{return {};}};const [raw,dir]=await Promise.all([store().readRaw('workspace'),store().readRaw('directory')]);return {...parse(raw),...parse(dir)}; }
const INTERVAL_MS = Math.max(6, Number(process.env.MONITOR_INTERVAL_HOURS) || 24) * 60 * 60 * 1000;
// Funders from the team's directory are rotated: every site at least weekly («مجال صحي» ones every cycle),
// at most DIRECTORY_BATCH sites per run, with a directory-only run every DIRECTORY_TICK_HOURS to spread them out.
const DIRECTORY_BATCH = Math.min(100, Math.max(1, Number(process.env.MONITOR_DIRECTORY_BATCH) || directory.DEFAULT_BATCH));
const DIRECTORY_TICK_MS = Math.max(1, Number(process.env.MONITOR_DIRECTORY_TICK_HOURS) || 3) * 60 * 60 * 1000;
const HEADERS = { 'user-agent': 'QalbiOpportunityRadar/1.0 (+https://rased.farq.sa)', accept: 'text/html,application/xhtml+xml' };
const fetcher = createFetcher({ headers: HEADERS, fetchImpl: saudiRelay.relayFetch });
const SUPPORT = /منح|دعم|تمويل|رعاية|فرص|فرصة|جائزة|مبادرة|إغاث|صحي/;
const ACTION = /(?:تطلق|إطلاق|اطلاق|فتح)\s+(?:باب\s+)?التسجيل\s+في\s+(?:بوابة|منصة)\s+(?:المنح|الدعم)|فتح\s*باب|(?:سيتم\s+)?فتح\s+(?:باب\s+)?(?:التقديم|الطلبات|الترشيح|استقبال)|استقبال\s+(?:طلبات|الطلبات)|بدء\s+التقديم|بدأ\s+التقديم|التقديم\s+(?:مفتوح|متاح)|آخر\s*موعد|دعوة.{0,35}(?:للتقديم|بطلبات|للجمعيات|للجهات)|سجل.{0,45}(?:جهتك|الجمعية|الجهات).{0,35}(?:فرص|دعم|منح)|فرص\s+(?:المنح|الدعم).{0,35}(?:متاحة|جديدة|لعام|للعام)|تعلن.{0,50}(?:استقبال|فتح|بدء).{0,30}(?:الطلبات|التقديم|المنح)|ابدأ\s+الخدمة|تقدم\s+(?:بطلبك|الآن)|اطلب\s+الخدمة/;
const RULE_VERSION = 18;
const CLOSED = /(?:مغلق|انتهى|انتهت|أغلق|أُغلق|نفد المخصص)/;
const OPEN = /(?:مفتوح|متاح|متاحة|يستقبل الطلبات|استقبال الطلبات|التقديم مستمر)/;
// "غير متاح" / "لا يستقبل الطلبات" contain the open cues but say the opposite.
const NEGATED_OPEN = /(?:غير|ليس|ليست)\s+(?:مفتوح|مفتوحة|متاح|متاحة)|لا\s+(?:يستقبل|تستقبل|يتم\s+استقبال)\s+(?:الطلبات|طلبات)|(?:توقف|إيقاف|أوقف)\s+(?:استقبال|التقديم)/g;

function decodeEntities(value) {
  return String(value).replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|laquo|raquo|ndash|mdash|hellip|lsquo|rsquo|ldquo|rdquo);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const cp = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : all;
    }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',laquo:'«',raquo:'»',ndash:'–',mdash:'—',hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”'})[entity.toLowerCase()] || all;
  });
}
function plain(value) {
  return decodeEntities(String(value).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
}
/**
 * Review item 16: a 200 response is not proof the page was read. A bot challenge, a WAF block or a page that only
 * renders with JavaScript returns almost no text; such a check is a failure the team must see, not a quiet success.
 * Returns a short Arabic reason, or '' when the page has readable content.
 */
// Interstitial pages of the protection services themselves: their title or their own challenge script.
const CHALLENGE_PAGE = /<title[^>]*>\s*(?:Just a moment|Attention Required!|Access Denied|Request Rejected)|cf-browser-verification|cf-chl-|_cf_chl_opt|Incapsula incident/i;
// Words that ordinary pages also carry in scripts and contact forms (reCAPTCHA, Cloudflare's passive check, noscript
// notices). They mean a block only when the page offers almost nothing else.
const CHALLENGE_WORDS = /(?:challenge-platform|captcha|Access Denied|Request Rejected|_Incapsula_Resource|Please enable JavaScript|You need to enable JavaScript|يرجى تفعيل (?:الجافا ?سكربت|JavaScript))/i;
function pageLooksBlocked(html) {
  const raw = String(html || ''), text = plain(raw);
  const links = (raw.match(/<a\s[^>]*href=/gi) || []).length;
  if (text.length < 2000 && (CHALLENGE_PAGE.test(raw) || (links < 5 && CHALLENGE_WORDS.test(raw)))) return 'الصفحة تعرض حجبًا أو تحققًا آليًا بدل المحتوى';
  if (text.length < 150 && links < 3) return 'الصفحة شبه فارغة (قد تعمل بالجافاسكربت فقط)';
  return '';
}
function removeRepeatedRuns(value) {
  const words=plain(value).split(' ').filter(Boolean),seen=new Map();
  for(let i=0;i<=words.length-12;i++){
    const key=words.slice(i,i+10).join(' '),previous=seen.get(key);
    if(previous!==undefined){let length=10;while(previous+length<words.length&&i+length<words.length&&words[previous+length]===words[i+length])length++;if(length>=16){words.splice(i,length);seen.clear();i=-1;continue;}}
    else seen.set(key,i);
  }
  return words.join(' ');
}
function uniqueSentences(value) {
  const seen=new Set();
  return removeRepeatedRuns(plain(value).replace(/(?:article|section|div|span)\s*>?/gi,' ').replace(/(?:ابدأ الخدمة|تقييم الخدمة)/gi,' ').replace(/[<>]/g,' ')).split(/(?<=[.!؟])\s+/).filter(sentence=>sentence&&!seen.has(sentence)&&seen.add(sentence)).join(' ');
}
function cleanCatalogExcerpt(value,title='') {
  let clean=uniqueSentences(String(value)
    .replace(/\b(?:class|style)\s*=\s*["'][^"']*["']\s*>?/gi,' ')
    .replace(/(?:article|section|div|span)\s*>?/gi,' ')
    .replace(/\b(?:dga-prd__[\w-]+|arrow_outward|close\s+search)\b/gi,' ')
    .replace(/(?:ابدأ الخدمة|تقييم الخدمة|Skip to content)/gi,' '));
  if(title){
    const titleAt=clean.indexOf(title);
    if(titleAt>=0)clean=`${clean.slice(0,titleAt)} ${clean.slice(titleAt+title.length)}`.trim();
  }
  const email=clean.search(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
  if(email>=0)clean=clean.slice(0,email).trim();
  return clean.replace(/\s+/g,' ').trim().slice(0,650);
}
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex').slice(0, 20); }
function errorMessage(error) {
  const message=String(error?.message||error||'تعذر الاتصال بالمصدر');
  const code=error?.cause?.code||error?.code;
  return code&&!message.includes(code)?`${message} (${code})`:message;
}
function attr(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match ? decodeEntities(match[2]) : '';
}
function absoluteUrl(href, base) {
  try { const url = new URL(href, base); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
  catch { return ''; }
}
function linksIn(html, base) {
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi)) {
    const rawHref=attr(match[0].slice(0, match[0].indexOf('>') + 1), 'href');
    let href = absoluteUrl(rawHref, base);
    const baseUrl=new URL(base);
    const isNcnpCatalog=baseUrl.hostname.endsWith('ncnp.gov.sa')&&baseUrl.pathname==='/ar/products';
    const title = plain(match[0]);
    const catalogCta=isNcnpCatalog&&/(?:ابدأ\s+الخدمة|تقدم\s+(?:بطلبك|الآن)|اطلب\s+الخدمة)/.test(title);
    if(isNcnpCatalog&&!catalogCta)continue;
    if(!href&&isNcnpCatalog&&/^mailto:/i.test(rawHref))href=rawHref;
    let linkTitle=title;
    if (!href || linkTitle.length < 4 || linkTitle.length > 300) continue;
    const start = Math.max(0, match.index - 180);
    const end = Math.min(html.length, match.index + match[0].length + 260);
    let excerpt=plain(html.slice(start,end)).slice(0,520);
    if(isNcnpCatalog){
      const cardMarker='class="dga-prd__card"';
      const cardMarkerIndex=html.lastIndexOf(cardMarker,match.index);
      const cardStart=cardMarkerIndex<0?-1:html.lastIndexOf('<',cardMarkerIndex);
      const nextCard=html.indexOf(cardMarker,match.index+match[0].length);
      if(cardStart<0)continue;
      if(cardStart>=0){
        const cardHtml=html.slice(cardStart,nextCard>=0?nextCard:html.length);
        const cardTitle=plain(cardHtml.match(/<h[1-6]\b[^>]*class="[^"]*dga-prd__card-title[^"]*"[^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1]||'');
        const costTags=[...cardHtml.matchAll(/class="[^"]*dga-prd__tag[^"]*"[^>]*>([\s\S]*?)<\/span>/gi)].map(tag=>plain(tag[1]));
        const benefitType=costTags.find(tag=>/مجاني|خصم\s+خاص/.test(tag));
        const serviceCategory=costTags.find(tag=>!/قطاع|مجاني|خصم\s+خاص|رسوم/.test(tag));
        if(!benefitType)continue;
        const cta=linkTitle;
        if(cardTitle)linkTitle=cardTitle;
        excerpt=cleanCatalogExcerpt(plain(cardHtml).replace(cardTitle,' ').replace(cta,' '),cardTitle);
        links.push({title:linkTitle,url:href,excerpt,benefitType,serviceCategory});
        continue;
      }
    }
    links.push({ title:linkTitle, url: href, excerpt });
  }
  return links;
}
function normalizedDigits(text) { return latinDigits(text); }
const GREGORIAN_MONTHS = {'يناير':1,'فبراير':2,'مارس':3,'أبريل':4,'ابريل':4,'مايو':5,'يونيو':6,'يوليو':7,'أغسطس':8,'اغسطس':8,'سبتمبر':9,'أكتوبر':10,'اكتوبر':10,'نوفمبر':11,'ديسمبر':12};
// A date given only in Hijri is converted by lib/hijri.js (Abdulrhman's decision, 2027-01-01, in place of the earlier rule).
// This pattern still finds one that could not be turned into a day («نهاية رجب 1448هـ»), which is left for a human check.
const DATE_READER=2; // raised when dates are read in a new way, so unchanged pages are read again once
const HIJRI_DATE=/(?<!\d)14\d{2}\s*هـ|(?<!\d)(?:14\d{2}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]14\d{2})(?!\d)|(?:محرم|صفر|ربيع\s+(?:الأول|الاول|الآخر|الاخر|الثاني)|جماد[ىي]\s+(?:الأولى|الاولى|الآخرة|الاخرة|الثانية)|رجب|شعبان|رمضان|شوال|ذ[وي]\s+(?:القعدة|الحجة))\s*[,،]?\s*14\d{2}/;
/**
 * All real Gregorian dates in the text, in reading order: ISO (YYYY-MM-DD, YYYY/MM/DD),
 * D/M/YYYY and Arabic month names. Arabic-Indic and Persian digits are accepted.
 */
function datesIn(text) {
  const value = normalizedDigits(text);
  const found = [];
  const add = (index,end,year,month,day) => {
    year=Number(year);month=Number(month);day=Number(day);
    if(year>=2000&&year<=2099&&isRealDate(year,month,day)&&!found.some(item=>item.index<end&&index<item.end))found.push({date:`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`,index,end});
  };
  const monthPattern=Object.keys(GREGORIAN_MONTHS).join('|');
  const named=new RegExp(`(?<!\\d)(\\d{1,2})(?:\\s*(?:إلى|الى|حتى|[-–])\\s*(\\d{1,2}))?\\s*(${monthPattern})\\s*[,،]?\\s*(20\\d{2})(?!\\d)`,'g');
  for (const m of value.matchAll(named)) add(m.index,m.index+m[0].length,m[4],GREGORIAN_MONTHS[m[3]],m[2]||m[1]);
  for (const m of value.matchAll(/(?<!\d)(20\d{2})([-\/.])(\d{1,2})\2(\d{1,2})(?!\d)/g)) add(m.index,m.index+m[0].length,m[1],m[3],m[4]);
  for (const m of value.matchAll(/(?<!\d)(\d{1,2})(?:\s*\/\s*(\d{1,2})\s*\/\s*|([.-])(\d{1,2})\3)(20\d{2})(?!\d)/g)) {
    const a=Number(m[1]),b=Number(m[2]||m[4]); add(m.index,m.index+m[0].length,m[5],a>12?b:b>12?a:b,a>12?a:b>12?b:a);
  }
  return found.sort((a,b)=>a.index-b.index);
}
function extractDeadline(text) {
  return datesIn(text).map(item=>item.date).sort().at(-1)||'';
}
const DEADLINE_CUE=/(?:آخر\s*(?:موعد|يوم)|موعد\s*(?:الإغلاق|الإقفال|انتهاء\s+التقديم|التقديم\s+النهائي)|(?:إغلاق|انتهاء|نهاية)\s+(?:فترة\s+)?(?:باب\s+)?(?:التقديم|التسجيل|استقبال\s+الطلبات)|يستمر\s+(?:التقديم|استقبال\s+الطلبات)\s+(?:حتى|إلى)|تاريخ\s*(?:الإغلاق|انتهاء\s+العرض)|ينتهي\s+(?:العرض|التقديم|التسجيل|استقبال\s+(?:الطلبات|طلبات))|يغلق\s+(?:باب\s+)?التقديم|صالح\s+حتى|ساري\s+حتى|العرض\s+ينتهي)(?:[^،؛.]|(?<=\d)\.(?=\d)){0,100}/;
/**
 * The closing date that follows an explicit deadline cue. The first date after the
 * cue is the deadline; a later date in the same sentence (results, start of work)
 * is not. A range ("من … إلى …") yields its end.
 */
// An application period written as a range («خلال الفترة من 11 إلى 19 نوفمبر 2026»): the period closes on the end
// date of the last such range in the text (a two-phase call closes when its last phase does).
function periodEnd(text) {
  const value=normalizedDigits(text);
  const ends=[...value.matchAll(/(?:الفترة|خلال)\s+(?:من\s+)?[^.؛]{0,200}/g)].flatMap(m=>datesIn(m[0]).map(d=>d.date));
  // «استقبال الطلبات من 27 ديسمبر إلى 7 يناير 2027»: only the date after the connector closes the period; a start alone never does.
  for(const m of value.matchAll(/(?:استقبال\s+(?:الطلبات|طلبات\s+المنح)|التقديم)\s+من\s+[^.؛]{3,60}?\s(?:إلى|الى|حتى)\s+([^.؛]{0,60})/g)){const end=datesIn(m[1])[0];if(end)ends.push(end.date);}
  return ends.sort().at(-1)||null;
}
/** The closing date a text gives, and the Hijri words it was converted from when the text gives no Gregorian one. */
function readDeadline(text) {
  const stated=statedDeadline(text);
  if(stated)return {deadline:stated,hijri:null};
  const converted=convertHijri(text),deadline=statedDeadline(converted.text)||null;
  return {deadline,hijri:deadline&&converted.from.get(deadline)||null};
}
function extractExplicitDeadline(text) { return readDeadline(text).deadline; }
function statedDeadline(text) {
  const cue=normalizedDigits(text).match(DEADLINE_CUE);
  if(!cue)return periodEnd(text);
  const dates=datesIn(cue[0]);
  if(!dates.length)return null;
  let chosen=dates[0];
  for(let i=1;i<dates.length;i++){
    const gap=cue[0].slice(dates[i-1].end,dates[i].index);
    if(/^\s*م?\s*(?:إلى|الى|حتى|لغاية|ولغاية|[-–—])\s*$/.test(gap))chosen=dates[i];
    else break;
  }
  // A later phase written as a period («المرحلة الثانية … خلال الفترة من … إلى …») closes the call.
  const period=periodEnd(text);
  return period&&period>chosen.date?period:chosen.date;
}
/** A deadline cue whose only date is Hijri and names no exact day: the window needs a human check. */
function hasHijriOnlyDeadline(text) {
  const cue=normalizedDigits(text).match(DEADLINE_CUE);
  return Boolean(cue)&&HIJRI_DATE.test(cue[0])&&!readDeadline(text).deadline;
}
/** A deadline cue whose date names no year («آخر موعد للتقديم 7 يناير»): quoted for the team, never completed by a guess. */
const YEARLESS_DATE=new RegExp(`(?<!\\d)\\d{1,2}\\s*(?:${Object.keys(GREGORIAN_MONTHS).join('|')}|${MONTH_NAME})(?![\\p{L}])(?!\\s*[,،]?\\s*(?:20|14)\\d{2})`,'u');
function yearlessDeadline(text) {
  const cue=normalizedDigits(text).match(DEADLINE_CUE);
  if(!cue||datesIn(cue[0]).length)return '';
  return cue[0].match(YEARLESS_DATE)?.[0].replace(/\s+/g,' ')||'';
}
function isExpired(deadline) { return isPastDeadline(deadline); }
function isOpportunity(text) { return SUPPORT.test(text) && ACTION.test(text); }
// Site chrome (menus, footer, account links) whose surrounding text happens to mention a grant.
const UTILITY_LINK=/^(?:الرئيسية|الصفحة الرئيسية|اتصل بنا|تواصل معنا|من نحن|عن\s+(?:المؤسسة|الجمعية|الصندوق|المركز)|الأسئلة الشائعة|تسجيل الدخول|دخول|تسجيل جديد|إنشاء حساب|نسيت كلمة المرور|سياسة الخصوصية|الخصوصية|الشروط والأحكام|شروط الاستخدام|خريطة الموقع|المركز الإعلامي|الوظائف|English|EN|Login|Home|Contact(?:\s+us)?)$/i;
/** Links that may be announcements: the link's own text is not site navigation, and the link or its surrounding text signals a grant call. */
function candidateLinks(links) {
  return links.filter(link=>!UTILITY_LINK.test(plain(link.title||'').replace(/[\s|·»›>-]+$/,'').trim())&&isOpportunity(`${link.title} ${link.excerpt}`));
}
function isOfficialAsfGrant(item) {
  return String(item.sourceName||'').startsWith('صندوق دعم الجمعيات') && /منحة/.test(String(item.title||''));
}
function isUsefulOpportunity(item) {
  const title=plain(item.title||'');
  if(item.sourceId===ANNOUNCEMENTS_ID)return !cycles.isSkipped(item.opportunityUrl);
  if(hubs.isHub(item))return true; // the hub's reader already dropped what is not a call
  if(isOfficialAsfGrant(item))return true;
  if(String(item.confidence||'').includes('تقويم صندوق دعم الجمعيات'))return true;
  if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع'))return true;
  if(title.includes('@')||/^(?:كيف|لماذا|متى|أين)(?:\s|$)|^ما\s+(?:هي|هو)(?:\s|$)|^(?:تواصل معنا|اتصل بنا)(?:\s|$)/.test(title))return false;
  return isOpportunity(`${title} ${item.excerpt||''}`);
}
function catalogDuplicateKey(item) {
  if(!String(item.confidence||'').includes('دليل خدمات ممكني القطاع')){
    // Same source listing the same announcement URL under several titles (e.g. headline + "read more").
    const url=canonicalUrl(item.opportunityUrl);
    if(!url||url===canonicalUrl(item.sourceUrl))return '';
    return `url|${item.sourceId||item.sourceName||''}|${url}`;
  }
  try {
    const host=new URL(item.opportunityUrl||'').hostname.replace(/^www\./i,'').toLowerCase();
    const title=plain(item.title||'').normalize('NFKC').toLocaleLowerCase('ar').replace(/[\s\p{P}\p{S}]+/gu,' ').trim();
    return host&&title?`${item.sourceName||''}|${host}|${title}`:'';
  }catch{return '';}
}
// Sources removed from monitoring: their earlier findings are hidden unless the team tracks them.
const RETIRED_SOURCES=[{id:'ncnp-competitions',url:'https://ncnp.gov.sa/ar/competitions'},{id:'rajhi-humanitarian',url:'https://alrajhihum.org.sa'}];
function isRetiredSourceItem(item) {
  const url=String(item.sourceUrl||'');
  return RETIRED_SOURCES.some(source=>item.sourceId===source.id||url.startsWith(source.url));
}
// Site navigation captured with the announcement text (icon names, menu labels) is noise for the team.
const NAV_LABELS=/(?:^|\s)(?:الرئيسية|اتصل بنا|من نحن|المركز الإعلامي|الأسئلة الشائعة|تسجيل الدخول|القائمة)(?=\s|$)/g;
function cleanExcerpt(value) {
  let text=String(value||'').replace(/\b[a-z]+(?:_[a-z]+)+\b|\b(?:close|search|menu|notes|home|expand_more|chevron_left|chevron_right)\b/g,' ').replace(/\s+/g,' ').trim();
  if((text.match(NAV_LABELS)||[]).length>=2)return '';
  return text;
}
const ASF_SUMMARY_ID='asf-calendar-closed';
/** When every ASF grant has passed its window in the published calendar, show one card instead of one per grant. */
function collapseClosedAsfGrants(items,trackedIds) {
  const asf=items.filter(item=>isOfficialAsfGrant(item)&&asfCalendarWindow(item));
  if(asf.length<2||asf.some(item=>item.windowStatus!=='مغلق'))return items;
  const hidden=asf.filter(item=>!trackedIds.has(String(item.id)));
  if(hidden.length<2)return items;
  const year=asfCalendarWindow(hidden[0]).year;
  const titles=hidden.map(item=>String(item.title||'').replace(/^منحة\s+/,'')).join('، ');
  const summary={id:ASF_SUMMARY_ID,summary:true,summaryOf:hidden.map(item=>item.id),title:`منح صندوق دعم الجمعيات · انتهت فترات تقويم ${year}`,sourceName:'صندوق دعم الجمعيات · تقويم المنح',sourceUrl:'https://asf.gov.sa/ar/grants-calendar',opportunityUrl:'https://asf.gov.sa/ar/grants-calendar',applicationUrl:null,windowStatus:'مغلق',deadline:null,
    excerpt:`انتهت فترات التقديم في تقويم الصندوق الرسمي لعام ${year} لـ${hidden.length} منحة: ${titles}. لم يُنشر تقويم ${year+1} بعد؛ يفحص المرصد صفحة التقويم في كل دورة وينبّه عند صدوره.`,
    confidence:`المصدر الرسمي: تقويم المنح ${year}`,evidence:'الحالة مأخوذة من التقويم الرسمي المنشور، لا من استنتاج آلي.',
    requirements:'استعد قبل صدور التقويم: حدّث بيانات الجمعية في بوابة المركز الوطني (الصندوق يُسقط الأهلية عن غير المحدّثة)، وجهّز القوائم المالية المعتمدة وموافقة جهة الإشراف الفني.',
    firstSeen:hidden.map(item=>item.firstSeen).filter(Boolean).sort()[0]||null,lastSeen:hidden.map(item=>item.lastSeen).filter(Boolean).sort().at(-1)||null,
    fitOverride:'متابعة تقويم المنح',fitReasonOverride:'لا نافذة متاحة الآن؛ هذه بطاقة واحدة بدل بطاقة لكل منحة. تتفرع إلى المنح عند صدور التقويم الجديد.'};
  return [...items.filter(item=>!hidden.includes(item)),summary];
}
async function publishedOpportunities(state) {
  const rounds=cycles.allRounds(state.cycles||{});
  const items=Object.values(state.opportunities||{}).filter(isUsefulOpportunity).map(item=>hubs.withKnownRound(item,rounds)).map(item=>withOfficialCalendar(item,{newestCalendar:Number(state.sources?.['asf-calendar']?.calendarYear)||0})).map(item=>isExpired(item.deadline)?{...item,windowStatus:'مغلق'}:item).map(item=>({...item,excerpt:cleanExcerpt(item.excerpt)}));
  let workspace={};
  workspace=await readWorkspace();
  const trackedIds=new Set([
    ...Object.keys(workspace.opportunityApplications||{}),
    ...(workspace.tasks||[]).filter(task=>task.status!=='مكتملة'&&task.relatedType==='فرصة مرصودة').map(task=>String(task.relatedId))
  ]);
  const groups=new Map(),result=[];
  for(const item of collapseClosedAsfGrants(items.filter(item=>!(isRetiredSourceItem(item)||hubs.isStale(item,riyadhDate()))||trackedIds.has(String(item.id))),trackedIds)){
    const key=catalogDuplicateKey(item);
    if(!key){result.push(item);continue;}
    groups.set(key,[...(groups.get(key)||[]),item]);
  }
  for(const [key,group] of groups){
    if(group.length===1){result.push(group[0]);continue;}
    const tracked=group.filter(item=>trackedIds.has(String(item.id)));
    if(tracked.length>1){result.push(...group);continue;}
    const winner=[...(tracked.length?tracked:group)].sort((a,b)=>{
      const directness=item=>{try{return new URL(item.opportunityUrl).pathname.replace(/\/+$/,'').length;}catch{return 0;}};
      return directness(b)-directness(a)||String(b.excerpt||'').length-String(a.excerpt||'').length;
    })[0];
    result.push({...winner,firstSeen:group.map(item=>item.firstSeen).filter(Boolean).sort()[0]||winner.firstSeen,lastSeen:group.map(item=>item.lastSeen).filter(Boolean).sort().at(-1)||winner.lastSeen,catalogListings:group.map(item=>({sourceUrl:item.sourceUrl,opportunityUrl:item.opportunityUrl})),duplicateListingCount:group.length});
  }
  return hubs.mergeRounds(result,{tracked:trackedIds,today:riyadhDate()});
}
const ASF_CALENDAR_YEAR=2026; // the year the months below were read for
/** newestCalendar: the latest calendar year seen on the fund's page. Until one after ASF_CALENDAR_YEAR appears, its grants stay closed. */
function asfCalendarWindow(item,{now=new Date(),newestCalendar=0}={}) {
  if(!isOfficialAsfGrant(item))return null;
  const title=plain(item.title||'');
  const source=String(item.sourceName||'');
  let months=null;
  if(source.includes('المنح الموجهة'))months=[5,11];
  else if(/توليد مصادر الإيراد/.test(title)||/التكاليف التشغيلية للبرامج الإغاثية/.test(title))months=[9,9];
  else if(/رأس المال البشري/.test(title))months=[7,8];
  else if(/البرامج والمشاريع/.test(title))months=[5,9];
  else if(/تنمية الموارد المالية/.test(title))months=[7,11];
  else if(/المصروفات التأسيسية|المصروفات التشغيلية|الطارئ التشغيلي|الطارئ الإغاثي/.test(title))months=[5,11];
  if(!months)return null;
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'numeric'}).formatToParts(now);
  const year=Number(parts.find(part=>part.type==='year')?.value),month=Number(parts.find(part=>part.type==='month')?.value);
  const waiting=year>ASF_CALENDAR_YEAR&&newestCalendar<year&&item.windowStatus!=='مفتوح';
  const status=year<2026?'مغلق':waiting?'مغلق':year>2026?'يحتاج تحقق':month<months[0]?'موسمي':month>months[1]?'مغلق':'مفتوح';
  const names=['','يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  const range=months[0]===months[1]?names[months[0]]:`${names[months[0]]}–${names[months[1]]}`;
  const emergency=/الطارئ\s+(?:التشغيلي|الإغاثي)/.test(title);
  const emergencyAid=/الطارئ\s+الإغاثي/.test(title);
  const emergencyOperating=/الطارئ\s+التشغيلي/.test(title);
  const outsideEmergencyWindow=emergency&&year===2026&&(month<months[0]||month>months[1]);
  // The live ASF product pages currently display both emergency services as closed.
  // Keep that current status ahead of the generic calendar/FAQ wording.
  const currentEmergencyClosed=emergency&&year===2026&&month>months[1];
  const effectiveStatus=currentEmergencyClosed?'مغلق':outsideEmergencyWindow?'يحتاج تحقق':status;
  const note=waiting?`انتهت فترات تقويم ${ASF_CALENDAR_YEAR}، ولم يُنشر تقويم ${year} بعد.`:year>2026?'الجدول المنشور المتاح يخص عام 2026 فقط؛ تحقق من تقويم العام الحالي وصفحة المنتج قبل اعتماد حالة التقديم.':currentEmergencyClosed?'صفحة المنتج الرسمية تعرض الخدمة حاليًا «مغلق». انتهت فترة تقويم 2026 المنشورة (مايو–نوفمبر)؛ لا تعتمد فتحها إلا بعد تحديث رسمي جديد.':outsideEmergencyWindow&&emergencyOperating?'تقويم 2026 يحدد فترة مايو–نوفمبر، بينما تذكر الأسئلة الشائعة إتاحة الطارئ التشغيلي طوال العام؛ صفحة المنتج تعرض «مغلق» حاليًا، لذا لا يُعتمد التقديم إلا بعد تأكيد الحالة من البوابة.':outsideEmergencyWindow&&emergencyAid?'تقويم 2026 يحدد فترة مايو–نوفمبر؛ صفحة المنتج تعرض «مغلق» حاليًا. تحقق من البوابة عند ظهور حالة طارئة أو إعلان رسمي جديد.':`تقويم صندوق دعم الجمعيات الرسمي لعام 2026 يحدد فترة هذه المنحة في ${range} 2026، وتستمر خلال الفترة أو حتى نفاد المخصص. لا يحدد التقويم يوم إغلاق بعينه.`;
  return {status:effectiveStatus,note,year:ASF_CALENDAR_YEAR,months,range,emergencyAid,emergencyOperating,currentEmergencyClosed};
}
function withOfficialCalendar(item,options) {
  const calendar=asfCalendarWindow(item,options);
  if(!calendar)return item;
  const faqUrl=calendar.emergencyOperating?'https://www.asf.gov.sa/ar/knowledge-center/faq?section=7':calendar.emergencyAid?'https://www.asf.gov.sa/ar/knowledge-center/faq?section=8':null;
  const productUrl=calendar.emergencyOperating?'https://asf.gov.sa/ar/services/regular-grant-products/6':calendar.emergencyAid?'https://asf.gov.sa/ar/services/regular-grant-products/7':item.opportunityUrl||item.sourceUrl;
  const eligibility=calendar.emergencyOperating?'تأهيل مشروط: لا تنطبق إلا عند وجود ظرف مالي أو إداري استثنائي يهدد استمرارية الجمعية، مع مسوغات وخطة تعافٍ.':calendar.emergencyAid?'تأهيل مشروط: حالة طارئة أو كارثة واحتياج إغاثي، مع تخصص الجمعية في البرامج الإغاثية أو خبرة مثبتة بتنفيذها. يلزم تحقق الفريق من انطباق ذلك على قلبي.':'';
  const requirements=calendar.emergencyOperating?'قوائم مالية معتمدة للسنة السابقة؛ محضر مجلس الإدارة موضحًا الظرف؛ خطة تعافٍ؛ تقرير يشرح الوضع المالي أو الإداري وأسبابه؛ موازنة تشغيلية تفصيلية معتمدة للسنة الحالية. بعد صرف المنحة لا يجوز طلب منحة أخرى خلال سنة الصرف، ولا التقديم على هذه المنحة قبل مضي 3 سنوات.':calendar.emergencyAid?'تقرير الدعم السابق والقوائم المالية المعتمدة؛ محضر مجلس الإدارة؛ تقرير الاحتياج الإغاثي؛ موازنة تفصيلية تشمل تكلفة التدخل ومساهمة الصندوق والجمعية؛ تخصص أو خبرة إغاثية؛ وخطة استجابة وتوزيع وتنسيق حكومي.':'';
  const applicationMethod=calendar.emergencyOperating?'حاليًا مغلق بحسب صفحة الخدمة. عند إعادة فتحه: ابدأ الخدمة في بوابة الصندوق، سجّل دخول مفوض الجمعية عبر المركز الوطني، ثم اختر جمعية قلبي وأرسل الطلب من لوحة المفوض.':calendar.emergencyAid?'حاليًا مغلق بحسب صفحة الخدمة. عند إعلان الفتح: ابدأ الخدمة في بوابة الصندوق، سجّل دخول مفوض الجمعية عبر المركز الوطني، ثم اختر جمعية قلبي وأرسل الطلب من لوحة المفوض.':'التقديم عبر بوابة صندوق دعم الجمعيات. راجع حالة المنحة في البوابة؛ فالتقويم يحدد فترة شهرية وقد ينفد المخصص قبل انتهائها.';
  const fitOverride=calendar.emergencyOperating?'تمويل مشروط':calendar.emergencyAid?'إغاثة مشروطة':null;
  const fitReasonOverride=calendar.emergencyOperating?'ليست منحة تشغيل اعتيادية: لا تُتابع لقلبي إلا إذا وُثّق ظرف مالي أو إداري استثنائي يهدد استمرارية الجمعية؛ وتُراجع قيود سنة الصرف والثلاث سنوات.':calendar.emergencyAid?'ليست منحة علاج صحي اعتيادية: تتطلب حالة إغاثية وخبرة أو تخصصًا إغاثيًا مثبتًا؛ لم يُثبت ذلك من بيانات قلبي المتاحة، لذلك تُصنف كملاءمة مشروطة.':null;
  return {...item,windowStatus:calendar.status,deadline:null,applicationUrl:item.applicationUrl||'https://services.asf.gov.sa/',applicationLinkType:'portal',applicationMethod,eligibility:eligibility||item.eligibility,requirements:requirements||item.requirements,officialProductUrl:productUrl,calendarUrl:'https://asf.gov.sa/public-storage/grants_calendar/grants_calendar_2026v1.pdf',faqUrl,fitOverride,fitReasonOverride,excerpt:`${item.excerpt||item.title} · ${calendar.note}`,confidence:'المصدر الرسمي: صفحة الخدمة وتقويم المنح 2026',evidence:calendar.note};
}
/**
 * A title that only names past years (e.g. "منحة 2024") is an old announcement.
 * A title that also names the current or a later year ("دورة 2025-2026") is not.
 * The current year is the Riyadh calendar year, not the server's.
 */
function hasOldExplicitYear(text, now=new Date()) {
  const year = Number(riyadhDate(now).slice(0,4));
  const years = [...normalizedDigits(text).matchAll(/(?<!\d)(20\d{2})(?!\d)/g)].map(match=>Number(match[1]));
  return years.some(value=>value<year) && !years.some(value=>value>=year);
}
/**
 * Window status from page wording. Negated open cues count as closed; a page that
 * shows both open and closed wording (e.g. "closed" plus a menu item "الخدمات المتاحة")
 * is not decided automatically.
 */
function windowStatusFromText(text) {
  const value=String(text||'');
  const negated=value.search(NEGATED_OPEN)>=0;
  const rest=value.replace(NEGATED_OPEN,' ');
  const closed=negated||CLOSED.test(rest),open=OPEN.test(rest);
  return closed&&!open?'مغلق':open&&!closed?'مفتوح':'يحتاج تحقق';
}
function makeSource(id, name, url, kind='website') { return {id,name,url,kind}; }
async function sources() { return buildSources(await readDonors(), await readWorkspace()); }
/** The monitor's source list for the given donors file and workspace (no I/O). */
// Funder sites the radar cannot check for reasons on the site's side (seen in the December 2026 logs). They go to
// manual review with the reason instead of failing on every run; the team contacts the funder directly.
const DEAD_DOMAIN = 'نطاق موقع الجهة لم يعد يعمل (ديسمبر 2026) ولم نجد موقعًا رسميًا بديلًا مؤكدًا. تواصل مع الجهة أو راجع سجل المركز الوطني لمعرفة موقعها.';
const BOT_BLOCK = 'موقع الجهة يمنع الفحص الآلي (ديسمبر 2026). راجعه من المتصفح يدويًا.';
const NO_CONNECTION = 'موقع الجهة لا يستجيب لخادم الراصد الموجود خارج المملكة (ديسمبر 2026)، وقد يكون الوصول مقصورًا على داخل المملكة. راجعه من المتصفح يدويًا.';
const MANUAL_SITES = {
  's-alsadlan.com': 'نطاق موقع الجهة لم يعد موجودًا (ENOTFOUND، ديسمبر 2026). تواصل مع الجهة هاتفيًا أو عبر سجل المركز الوطني لمعرفة موقعها الجديد.',
  'mhf.org.sa': 'نطاق موقع الجهة لا يعمل (ENOTFOUND، ديسمبر 2026). تواصل مع الجهة عبر بياناتها في سجل المركز الوطني.',
  'sssf.org.sa': 'شهادة الأمان في موقع الجهة لا تطابق اسم الموقع (ديسمبر 2026)، فلا يُفحص آليًا. راجعه يدويًا أو تواصل مع الجهة.',
  'aldabbagh-foundation.com': 'شهادة الأمان في موقع الجهة لا تعمل (ديسمبر 2026)، فلا يُفحص آليًا. راجعه يدويًا أو تواصل مع الجهة.',
  'abh.org.sa': 'موقع الجهة يمنع الفحص الآلي (robots.txt) ويحجب الطلبات الآلية. راجعه من المتصفح يدويًا.',
  // Checked again on 29 Dec 2026 against the production night run.
  'donations.sa': 'نطاق منصة «تبرع» مسجل لكن بلا عنوان خادم (ديسمبر 2026)، مع أن موقع الوزارة ما زال يشير إليه. راجع صفحة منصات الوزارة hrsd.gov.sa/ministry-platforms.',
  'csr.sdp.gov.sa': 'المنصة الوطنية للمسؤولية الاجتماعية لا تعرض محتواها إلا بتشغيل الصفحة في المتصفح. راجعها يدويًا.',
  'alrebdi.sa': 'بوابة منح الوقف لا تعرض محتواها إلا بتشغيل الصفحة في المتصفح. راجعها يدويًا.',
  'alsudaischarity.com': DEAD_DOMAIN,
  'albasaer.net': DEAD_DOMAIN,
  'zahwahco.com': DEAD_DOMAIN,
  'alhamdancharity.org.sa': DEAD_DOMAIN,
  'alibrahimfoundation.com': `${DEAD_DOMAIN} تنبيه: alibrahimfoundation.org مؤسسة أخرى في أوغندا.`,
  'aaafnd.com': 'موقع الجهة يعيد صفحة فارغة، وصفحته المسجلة غير موجودة (404، ديسمبر 2026). تواصل مع الجهة لمعرفة موقعها الحالي.',
  'mabarah.com': 'موقع الجهة لم يعرض محتوى يمكن قراءته آليًا (ديسمبر 2026). راجعه من المتصفح يدويًا.',
  'advancedpetrochem.com': 'شهادة الأمان في موقع الجهة ناقصة السلسلة (ديسمبر 2026)، فلا يُفحص آليًا. راجعه يدويًا.',
  'sabic.com': 'موقع الجهة يعيد توجيه الفحص الآلي بلا نهاية فلا تُفتح الصفحة (ديسمبر 2026). راجعه من المتصفح يدويًا.',
  'hailah.sa': BOT_BLOCK,
  'kaec.net': BOT_BLOCK,
  'jch.org.sa': BOT_BLOCK,
  'tawuniya.com.sa': BOT_BLOCK,
  'tawuniya.com': BOT_BLOCK,
  // The connection never opens from the radar's server (US region), night after night. Remove these lines after
  // moving the service to a region that reaches them.
  ...Object.fromEntries(['ehsan.sa', 'hmg.com', 'alkhodari.com', 'new.asqgrp.com', 'bupa.com.sa', 'aljazirabank.com.sa', 'bankalbilad.com.sa', 'sib.com.sa', 'anb.com.sa', 'bsf.sa', 'sab.com'].map(host => [host, NO_CONNECTION])),
};
// Official addresses that moved: the stored one no longer resolves, and the new one was opened on 29 Dec 2026.
// csr.sdp.gov.sa is the address on the ministry's page hrsd.gov.sa/ar/ministry-services/electronic-portals.
const MOVED_HOSTS = { 'csr.gov.sa': 'csr.sdp.gov.sa', 'www.csr.gov.sa': 'csr.sdp.gov.sa', 'sasref.com.sa': 'www.sasref.com.sa' };
function currentAddress(value) {
  try { const url = new URL(value), host = MOVED_HOSTS[url.hostname]; if (!host) return value; url.hostname = host; url.protocol = 'https:'; return url.href; } catch { return value; }
}
// Funding sources the team relies on: the national funds and platforms and the grant pages of the major foundations.
// Their daily success rate is the monitor's health figure (target 90%).
const PRIORITY_FIXED = new Set(['asf-calendar','asf-regular','asf-targeted','spsc-patient-safety-award','ncnp-products','saom-updates','health-endowment','health-endowment-news','sulaiman-rajhi-news','abdullah-rajhi-grants','subaie-asf-apply','ghoroos-grants','thumairi-grants','tabarru-national','ehsan-news','ehsan-partners','awqaf-news','waqfy-entity']);
// A site the relay in Saudi Arabia reaches is read like any other while the relay is set.
const manualSiteReason = url => { if (saudiRelay.relayed(url)) return ''; try { return MANUAL_SITES[new URL(url).hostname.replace(/^www\./, '')] || ''; } catch { return ''; } };
function buildSources(donors, workspace={}) {
  const allDonors=[...donors,...(workspace.customDonors||[])].map(donor=>({...donor,...(workspace.donorUpdates?.[String(donor.id)]||{})})).filter(donor=>!donor.mergedInto);
  const fixed = [
    makeSource('asf-calendar','صندوق دعم الجمعيات · تقويم المنح','https://asf.gov.sa/ar/grants-calendar','calendar'),
    makeSource('asf-regular','صندوق دعم الجمعيات · المنح الاعتيادية','https://asf.gov.sa/ar/services/regular-grant-products','grant-list'),
    makeSource('asf-targeted','صندوق دعم الجمعيات · المنح الموجهة','https://asf.gov.sa/ar/services/targeted-grant-products','grant-list'),
    (()=>{const source=makeSource('snih-grants','المعهد الوطني لأبحاث الصحة · فرص التمويل البحثي','https://snih.gov.sa/خدماتنا/المنح/','website');source.manualOnly=true;source.manualReason='صفحة المعهد مخصصة لمنح الأبحاث الصحية والفرق البحثية، وليست منحة عامة للجمعيات؛ قيّمها فقط عند وجود مشروع بحثي وشريك مؤهل. يتعذر فحصها آليًا من Railway بسبب مشكلة TLS، لذلك راجع الصفحة الرسمية يدويًا ووثّق الفرصة والموعد.';return source;})(),
    makeSource('spsc-patient-safety-award','المركز السعودي لسلامة المرضى · الجائزة الوطنية','https://www.spsc.gov.sa/ar/extradetails/awardinitiatives','patient-safety-award'),
    makeSource('qalbi-permit-main','المركز الوطني · تصريح التبرعات الإلكتروني qalbi.sa','https://es.ncnp.gov.sa/clds/17835','donation-license'),
    makeSource('qalbi-permit-store','المركز الوطني · تصريح التبرعات الإلكتروني qalbi-store.sa','https://es.ncnp.gov.sa/v5/nonprofits/view_license/15779','donation-license'),
    makeSource('ncnp-products','المركز الوطني · خدمات ممكني القطاع','https://ncnp.gov.sa/ar/products?page=0','website'),
    makeSource('saom-updates','مؤسسة أبناء علي الماجد · المستجدات','https://saom.sa/','website'),
    makeSource('health-endowment','صندوق الوقف الصحي · البرامج والشركاء','https://saudihef.org.sa/','website'),
    (()=>{const source=makeSource('rajhi-humanitarian','مؤسسة الراجحي الإنسانية · المنح','https://alrajhihum.org.sa/','website');source.manualOnly=true;source.manualReason='مراجعة ديسمبر 2026: مجال المؤسسة تنمية الشباب فقط ولا يشمل الصحة؛ نُقلت إلى المراجعة اليدوية لتقليل الإشعارات غير المناسبة.';return source;})(),
    // Funders found in the December 2026 funder review (reports/الجهات المانحة المناسبة لجمعية قلبي.md).
    makeSource('sulaiman-rajhi-news','مؤسسة سليمان الراجحي الخيرية · إعلانات المنح','https://rf.org.sa/news/','website'),
    makeSource('abdullah-rajhi-grants','مؤسسة عبدالله الراجحي الخيرية · تسجيل المشاريع','https://rajhifoundation.org/project-registration/','website'),
    makeSource('subaie-asf-apply','مؤسسة عبدالله بن إبراهيم السبيعي الخيرية · طلب منحة','https://asf.org.sa/ar/apply','website'),
    makeSource('ghoroos-grants','غُروس (مؤسسة محمد إبراهيم السبيعي وأولاده) · بوابة المنح','https://ghoroos.sa/%d8%a8%d9%88%d8%a7%d8%a8%d8%a9-%d8%a7%d9%84%d9%85%d9%86%d8%ad/','website'),
    makeSource('thumairi-grants','مؤسسة عبدالله الثميري الأهلية · رحلة المنح','https://aat.sa/pages/%D8%B1%D8%AD%D9%84%D8%A9-%D8%A7%D9%84%D9%85%D9%86%D8%AD/','website'),
    makeSource('health-endowment-news','صندوق الوقف الصحي · أخبار برامج المنح','https://saudihef.org.sa/news','website'),
    // National platforms (addresses opened and confirmed on 13 Dec 2026). «تبرع» is MHRSD's national donations
    // platform; its address donations.sa is the one in the ministry's user guide, but it stopped resolving. It and
    // ehsan.sa are in MANUAL_SITES until the radar's server can reach them.
    makeSource('tabarru-national','المنصة الوطنية للتبرعات «تبرع» · وزارة الموارد البشرية','https://donations.sa/','website'),
    makeSource('ehsan-news','منصة إحسان · المركز الإعلامي','https://ehsan.sa/mediacenter','website'),
    makeSource('ehsan-partners','منصة إحسان · شركاء الإحسان','https://ehsan.sa/partner','website'),
    makeSource('awqaf-news','الهيئة العامة للأوقاف · الأخبار','https://awqaf.gov.sa/ar/media-center/news','website'),
    makeSource('waqfy-entity','منصة وقفي · تسجيل جهة','https://waqfy.sa/entity','website'),
    (()=>{const source=makeSource('othaim-support','مؤسسة عبدالله العثيم الخيرية · مجالات الدعم','https://othaimcharity.sa/types/','website');source.manualOnly=true;source.manualReason='الصحة من مجالات دعم المؤسسة، ولا توجد بوابة تقديم عامة؛ التواصل عبر صفحة التواصل بملف مشروع. راجع يدويًا.';return source;})()
  ];
  for (const source of fixed) {
    const reason = manualSiteReason(source.url);
    if (reason && !source.manualOnly) { source.manualOnly = true; source.manualReason = reason; }
  }
  for (const source of fixed) source.priority = !source.manualOnly && PRIORITY_FIXED.has(source.id);
  const qalbiStore=makeSource('qalbi-store-projects','متجر قلبي · المنتجات المتاحة للطلب','https://qalbi-store.sa/','store-catalog');
  fixed.push(qalbiStore);
  const sourceKey = value => {
    const url = new URL(value);
    url.hash = '';
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  };
  const known = new Set(fixed.map(x => sourceKey(x.url)));
  const directoryRecords = directory.recordsByDonor(workspace);
  const healthNames = [];
  for (const donor of allDonors) {
    const linked = directoryRecords.get(String(donor.id)) || [];
    const study = siteStudy.studyForRecords(workspace, linked);
    if (siteStudy.isHealth(linked, study) && donor['الجهة']) healthNames.push(donor['الجهة']);
    // A URL the team entered wins; a funder the team already had keeps its own page and the normal cycle. The study's
    // monitor_url replaces the directory home page; the directory site is used only when there is nothing better.
    const { url: storedUrl, from } = siteStudy.monitoringUrl({ donor, records: linked, entry: study, teamUpdate: workspace.donorUpdates?.[String(donor.id)] || {} });
    if (!storedUrl) continue;
    const url = currentAddress(storedUrl);
    const tiered = Boolean(donor.directoryKey || from === 'study' || from === 'directory');
    let key; try { key = sourceKey(url); } catch { continue; }
    if (known.has(key)) continue;
    known.add(key);
    const source=makeSource(`donor-${donor.id}`, donor['الجهة'], url, 'website');
    const siteReason=manualSiteReason(url);
    source.manualOnly=donor['طريقة الرصد']==='يدوي'||Boolean(siteReason);
    source.manualReason=donor['ملاحظة الرصد']||siteReason;
    if (tiered) { source.tier = siteStudy.isHealth(linked, study) ? 'health' : 'weekly'; source.donorId = donor.id; source.urlFrom = from; }
    // Priority: a health funder whose grants or CSR page is known from the official-site study.
    source.priority = !source.manualOnly && source.tier === 'health' && from === 'study';
    fixed.push(source);
  }
  // Press coverage (and X, when a token is set) of the national funds, platforms, CSR programs and the radar's health funders.
  const news=makeSource('news-watch','الجهات المانحة في الأخبار والمنصات الاجتماعية','https://www.bing.com/news','news-watch');
  news.watch=newsWatch.watchList(healthNames);
  fixed.push(news);
  // Grant announcements typed daily on a public page (many first appear only on X): a lead, confirmed at the funder.
  fixed.push(makeSource(ANNOUNCEMENTS_ID,'إعلانات المنح المنشورة (المناسب)',cycles.SITEMAP,'grant-announcements'));
  // Funders' own announcement pages from that radar's list, except where the directory already reads the same site.
  const siteOf=url=>{try{return new URL(url).hostname.replace(/^www\./,'');}catch{return '';}},read=new Set(fixed.map(source=>siteOf(source.url)));
  for(const page of hubs.PAGES)if(!read.has(siteOf(page.url)))fixed.push(makeSource(page.id,page.name,page.url,page.kind));
  // Pages that gather grant calls from many funders, read as Saleh Malik's radar reads them.
  for(const hub of hubs.activeHubs())fixed.push(makeSource(hub.id,hub.name,hub.url,hub.kind));
  return fixed;
}
const ANNOUNCEMENTS_ID='grant-announcements';
function emptyState() { return { opportunities: {}, sources: {}, aliases: {}, status: { lastRunAt:null, nextRunAt:null, running:false, scanned:0, succeeded:0, failed:0, error:null } }; }
async function readState() {
  let raw;
  raw = await store().readRaw('monitor');
  if (raw === null) return emptyState();
  try {
    const state = JSON.parse(raw);
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('not an object');
    state.opportunities = state.opportunities && typeof state.opportunities === 'object' ? state.opportunities : {};
    state.sources = state.sources && typeof state.sources === 'object' ? state.sources : {};
    state.aliases = state.aliases && typeof state.aliases === 'object' ? state.aliases : {};
    state.status = state.status || emptyState().status;
    return state;
  } catch {
    // Never silently overwrite an unreadable state file: keep a copy for recovery first.
    // The copy is named by content, so the many reads between scans (every API call)
    // keep one copy per distinct broken file instead of a new one each time.
    const copy = `${STATE_FILE}.corrupt-${digest(raw)}`;
    let created = false;
    try { await fs.writeFile(copy, raw, { flag: 'wx', mode: 0o600 }); created = true; }
    catch (error) { if (error.code !== 'EEXIST') log.error('monitor_state_copy_failed', { code: error.code }); }
    if (created) log.error('monitor_state_unreadable', { preservedAs: path.basename(copy) });
    return emptyState();
  }
}
let stateWriteQueue = Promise.resolve();
function writeState(state) {
  // The monitor writes the state it built from its own scan; the scan lock keeps a second process from scanning at
  // the same time, so after a conflict its state is the one to keep.
  const job = stateWriteQueue.then(async () => {
    try { await store().writeRaw('monitor', JSON.stringify(state, null, 2)); }
    catch (error) { if (error.code !== 'STORE_CONFLICT') throw error; await store().writeRaw('monitor', JSON.stringify(state, null, 2), { force: true }); }
  });
  stateWriteQueue = job.catch(() => {});
  return job;
}
const MAX_RETRY_AFTER_WAIT_MS = 5000;
const FETCH_TIMEOUT_MS = 12000;
const MAX_PAGE_BYTES = 3_000_000;
const TIMEOUT_MESSAGE = 'انتهت مهلة الاتصال (12 ثانية)';
function isTimeout(error) { return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.cause?.name === 'TimeoutError' || String(error?.message||'').startsWith('انتهت مهلة الاتصال'); }
async function fetchPage(url, prior={}, {sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  const headers = {};
  if (prior.etag) headers['if-none-match'] = prior.etag;
  if (prior.lastModified) headers['if-modified-since'] = prior.lastModified;
  for(let attempt=0;attempt<2;attempt++) {
    try {
      // The timeout is armed by the fetcher when the request leaves the per-host queue
      // and also covers reading the body.
      const response = await fetcher.politeFetch(url, {headers, redirect:'follow'}, {timeoutMs:FETCH_TIMEOUT_MS});
      if (response.status === 304) return {notModified:true, etag:prior.etag||'', lastModified:prior.lastModified||''};
      if (!response.ok) {
        const error=new Error(`HTTP ${response.status}`);error.status=response.status;
        const wait=retryAfterMs(response.headers.get('retry-after'));
        if(wait!==null){error.retryAfterMs=wait;if(wait>MAX_RETRY_AFTER_WAIT_MS){error.noRetry=true;error.message=`HTTP ${response.status}: الموقع طلب الانتظار ${Math.ceil(wait/60000)} دقيقة قبل إعادة المحاولة`;}}
        throw error;
      }
      const type = String(response.headers.get('content-type') || '').toLowerCase();
      if (!type.includes('text/html') && !type.includes('xml')) {const error=new Error(`نوع محتوى غير مدعوم: ${type}`);error.noRetry=true;throw error;}
      const text = await readBody(response, {maxBytes:MAX_PAGE_BYTES});
      return {html:text, finalUrl:response.url||url, etag:response.headers.get('etag')||'', lastModified:response.headers.get('last-modified')||''};
    } catch(error) {
      if (isTimeout(error)) error.message = TIMEOUT_MESSAGE;
      const retryable=!error.noRetry&&(error.status===408||error.status===429||error.status>=500||!error.status&&(error.message==='fetch failed'||error.message===TIMEOUT_MESSAGE));
      if(attempt===1||!retryable){const wrapped=new Error(isTimeout(error)?TIMEOUT_MESSAGE:errorMessage(error));wrapped.robotsBlocked=!!error.robotsBlocked;wrapped.retryAfterMs=error.retryAfterMs;throw wrapped;}
      // Back off before the single retry; honour a short Retry-After.
      await sleep(Math.min(MAX_RETRY_AFTER_WAIT_MS,Math.max(1000+Math.floor(Math.random()*500),error.retryAfterMs||0)));
    }
  }
}
/** A file linked from a page (the PDF of a circular), as bytes. */
async function fetchBytes(url) {
  const response=await fetcher.politeFetch(url,{headers:{accept:'application/pdf'},redirect:'follow'},{timeoutMs:FETCH_TIMEOUT_MS});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  return readBody(response,{maxBytes:MAX_PAGE_BYTES*2,binary:true});
}
async function scanQalbiStoreCatalog() {
  const endpoint='https://qalbi-store.sa/_app/ucp/mcp';
  const payload={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'search_catalog',arguments:{meta:{'ucp-agent':{profile:'https://rased.farq.sa',version:'2026-08-25'}},catalog:{pagination:{limit:100}}}}};
  const response=await fetcher.politeFetch(endpoint,{method:'POST',headers:{'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)},{checkRobots:false});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const raw=await response.json();
  if(raw.error||raw.result?.isError)throw new Error(raw.error?.message||raw.result?.content?.map(item=>item.text||'').join(' ')||'تعذر قراءة دليل منتجات المتجر');
  let result=raw.result?.structuredContent||raw.result?.result||raw.result;
  if(!Array.isArray(result?.products)){
    const content=raw.result?.content?.map(item=>item.text||'').join('\n');
    if(content){try{result=JSON.parse(content);}catch{}}
  }
  if(!Array.isArray(result?.products))throw new Error('صيغة دليل منتجات المتجر غير متوقعة');
  const products=result.products;
  // Keep only aggregate availability counts; never retain product IDs, names, descriptions, or case details.
  return {productCount:products.length,availableProductCount:products.filter(product=>(product.variants||[]).some(variant=>variant.availability?.available===true)).length,checkedAt:new Date().toISOString(),catalogUrl:'https://qalbi-store.sa/_app/ucp/mcp'};
}
/**
 * Returns a stable id for a monitored opportunity. The id is derived from
 * source + URL + title, but if the title or the URL changed on the source, the
 * existing record is reused (matched by canonical URL or normalised title within
 * the same source) so team decisions linked to the id are not orphaned.
 */
function resolveOpportunityId(state, source, link, extra={}) {
  state.aliases = state.aliases || {};
  const raw = digest(`${source.id}|${link.url}|${link.title}`);
  if (state.opportunities[raw]) return raw;
  const aliased = state.aliases[raw];
  if (aliased && state.opportunities[aliased]) return aliased;
  const url = canonicalUrl(extra.opportunityUrl||link.url);
  const shared = new Set([canonicalUrl(source.url), canonicalUrl(extra.sourceUrl), canonicalUrl(link.sourcePageUrl)].filter(Boolean));
  const title = normalizeName(link.title);
  const sameSource = Object.values(state.opportunities).filter(item => item.sourceId ? item.sourceId === source.id : item.sourceName === source.name);
  const byUrl = url && !shared.has(url) ? sameSource.filter(item => canonicalUrl(item.opportunityUrl) === url) : [];
  const byTitle = title.length >= 8 ? sameSource.filter(item => normalizeName(item.title) === title) : [];
  const match = byUrl.length === 1 ? byUrl[0] : byUrl.length === 0 && byTitle.length === 1 ? byTitle[0] : null;
  if (!match) return raw;
  state.aliases[raw] = match.id;
  return match.id;
}
/** Marks an already-known opportunity as still listed when its page was not modified (HTTP 304). */
function touchOpportunity(state, source, link) {
  const id = state.aliases?.[digest(`${source.id}|${link.url}|${link.title}`)] || digest(`${source.id}|${link.url}|${link.title}`);
  if (state.opportunities[id]) state.opportunities[id].lastSeen = new Date().toISOString();
}
let newOpportunityHandler = null;
function setNewOpportunityHandler(handler) { newOpportunityHandler = typeof handler === 'function' ? handler : null; }
let sourceFailureHandler = null;
function setSourceFailureHandler(handler) { sourceFailureHandler = typeof handler === 'function' ? handler : null; }
// Daily change detection. Only sentences about grants, support or applying are compared, so a changing date, counter
// or news ticker elsewhere on the page is not a change. A change goes to the «تحتاج تحقق» list: it is never counted
// or alerted until a named team member approves it.
const CHANGE_CUE = /منح|منحة|دعم|تمويل|التقديم|تقديم|طلبات|الطلبات|استقبال|بوابة|شراك|المسؤولية الاجتماعية|مسار/;
const CHANGE_LIMIT = 300;
function relevantSentences(html) {
  const seen = new Set();
  return plain(html).split(/(?<=[.!؟:])\s+|\s{2,}|\s[|•·]\s/).map(x => x.trim()).filter(x => x.length >= 12 && x.length <= 400 && CHANGE_CUE.test(x) && !seen.has(x) && seen.add(x)).slice(0, 200);
}
/**
 * A source page that is itself an announcement (its main heading announces a grant call or a grants-portal
 * registration): the page is the opportunity. Returns { title, excerpt, text, publishedOn } or null.
 */
function pageAnnouncement(html) {
  const h1 = plain((String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  if (!h1 || h1.length < 12 || h1.length > 240) return null;
  const body = plain(html);
  const at = body.indexOf(h1);
  const text = at >= 0 ? body.slice(at, at + 2400) : body.slice(0, 2400);
  if (!(SUPPORT.test(h1) && ACTION.test(`${h1} ${text.slice(0, 900)}`))) return null;
  const published = datesIn(text.slice(h1.length, h1.length + 60))[0]?.date || null;
  return { title: h1, excerpt: text.slice(0, 680), text, publishedOn: published };
}
function noteChange(state, source, prior, html, links, now = new Date()) {
  const sentences = relevantSentences(html);
  const hash = digest(sentences.join('\n'));
  const before = Array.isArray(prior.relevantText) ? prior.relevantText : null;
  const previousHash = prior.relevantHash || null;
  // null until a check has stored its links: an empty stored list still makes the first call that appears a new one.
  const previousLinks = Array.isArray(prior.monitorLinks) ? new Set(prior.monitorLinks.map(link => link.url)) : null;
  prior.relevantHash = hash;
  prior.relevantText = sentences.slice(0, 120);
  if (!previousHash) return null;
  const old = new Set(before || []);
  const added = sentences.filter(x => !old.has(x)).slice(0, 6);
  const newLinks = (previousLinks ? links.filter(link => !previousLinks.has(link.url) && CHANGE_CUE.test(`${link.title} ${link.excerpt || ''}`)) : []).slice(0, 6).map(({ title, url }) => ({ title: String(title || '').slice(0, 200), url }));
  if (!added.length && !newLinks.length) return null;
  state.changes = state.changes && typeof state.changes === 'object' ? state.changes : {};
  const id = digest(`${source.id}|${hash}${added.length ? '' : `|${newLinks.map(link => link.url).join('|')}`}`);
  if (state.changes[id]) return null;
  state.changes[id] = { id, sourceId: source.id, sourceName: source.name, url: source.url, donorId: source.donorId ?? null, priority: Boolean(source.priority), detectedAt: now.toISOString(), added: added.map(x => x.slice(0, 400)), newLinks, status: 'تحتاج تحقق' };
  pruneChanges(state);
  log.info('monitor_change_detected', { sourceId: source.id, added: added.length, newLinks: newLinks.length });
  return state.changes[id];
}
// Keeps the list within CHANGE_LIMIT by dropping the oldest changes a person already decided on. A change still
// «تحتاج تحقق» is never dropped, however many there are (review item 14): only a person decides it away.
function pruneChanges(state) {
  const decided = Object.values(state.changes || {}).filter(x => x.status !== 'تحتاج تحقق').sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)));
  const pending = Object.keys(state.changes || {}).length - decided.length;
  for (const extra of decided.slice(Math.max(0, CHANGE_LIMIT - pending))) delete state.changes[extra.id];
}
function recordOpportunity(state, source, link, extra={}) {
  const text = String(link.title||'');
  const read = extra.noDeadline?{deadline:null,hijri:null}:readDeadline(link.excerpt||text);
  const signalText = `${text} ${link.excerpt||''}`;
  if ((!extra.currentOpen && !isOpportunity(signalText)) || hasOldExplicitYear(text)) return false;
  const id = resolveOpportunityId(state, source, link, extra);
  const old = state.opportunities[id];
  const previousTitle = old && old.title !== link.title ? old.title : null;
  const previousUrl = old && canonicalUrl(old.opportunityUrl) !== canonicalUrl(extra.opportunityUrl||link.url) ? old.opportunityUrl : null;
  const finalDeadline=extra.noDeadline?(extra.deadline||null):(extra.deadline||read.deadline||null);
  const deadlineHijri=finalDeadline?(extra.deadline?extra.deadlineHijri:read.hijri)||null:null;
  const hijriOnly=!extra.noDeadline&&!finalDeadline&&hasHijriOnlyDeadline(`${signalText} ${extra.excerpt||''}`);
  const yearless=!extra.noDeadline&&!finalDeadline?yearlessDeadline(`${signalText} ${extra.excerpt||''}`):'';
  const windowStatus=hijriOnly?'يحتاج تحقق':extra.windowStatus||(isExpired(finalDeadline)?'مغلق':windowStatusFromText(signalText));
  const unchanged=old&&!previousTitle&&!previousUrl&&old.windowStatus===windowStatus&&(old.deadline||null)===finalDeadline;
  state.opportunities[id] = {
    id, title:link.title, sourceName:source.name, sourceUrl:extra.sourceUrl || source.url,
    opportunityUrl:extra.opportunityUrl||link.url, applicationUrl:extra.applicationUrl||null, excerpt:extra.excerpt||link.excerpt||'', deadline:finalDeadline,
    windowStatus, applicationMethod:extra.applicationMethod||(extra.applicationUrl?'التقديم عبر رابط إلكتروني مكتشف في الإعلان.':'آلية التقديم غير محددة؛ راجع الإعلان أو المصدر.'),
    status:old?.status||'يحتاج تحقق', confidence:extra.confidence||'مرصود آليًا',
    firstSeen:old?.firstSeen||new Date().toISOString(), lastSeen:new Date().toISOString(),
    evidence:`${extra.evidence||'ظهر إعلان يتضمن دعمًا أو تمويلًا وخطوة تسجيل أو تقديم في مصدر الجهة.'}${hijriOnly?' الموعد النهائي مذكور في المصدر بتاريخ هجري دون يوم محدد؛ راجع النص المقتبس وتحقق منه يدويًا.':''}`,
    eligibility:extra.eligibility||old?.eligibility||null, requirements:extra.requirements||old?.requirements||null, amount:extra.amount||old?.amount||null,
    benefitType:extra.benefitType||old?.benefitType||null,
    publishedOn:extra.publishedOn||old?.publishedOn||null,
    region:extra.region||old?.region||null,
    serviceCategory:extra.serviceCategory||old?.serviceCategory||null,
    sourceId:source.id,
    openingDate:extra.openingDate||null,
    deadlineNote:yearless?`${yearless}، دون ذكر السنة في المصدر`:hijriOnly?'مذكور بالتاريخ الهجري فقط':null,
    deadlineHijri,
    deadlineBasis:deadlineHijri?'محوّل من التاريخ الهجري المذكور في المصدر':finalDeadline?'مذكور صراحة في المصدر':'غير معلن في المصدر',
    lastChangedAt:unchanged?(old.lastChangedAt||old.firstSeen):new Date().toISOString(),
    previousVersions:[...(previousTitle||previousUrl?[{title:old.title,opportunityUrl:old.opportunityUrl,until:new Date().toISOString()}]:[]),...(old?.previousVersions||[])].slice(0,10)
  };
  // Only items the team will actually see (isUsefulOpportunity) may trigger a task or push alert.
  if (!old && !String(state.opportunities[id].confidence||'').includes('دليل خدمات ممكني القطاع') && state.opportunities[id].windowStatus !== 'مغلق' && isUsefulOpportunity(state.opportunities[id])
    // The same round read from another page is already on the list, with its own task.
    && !Object.values(state.opportunities).some(other=>other.id!==id&&hubs.sameRound(other,state.opportunities[id]))) {
    try { newOpportunityHandler?.(state.opportunities[id]); } catch (error) { log.error('new_opportunity_handler_failed', {error}); }
  }
  return !old;
}
function currentStatus(text) {
  const start = text.search(/(?:منحة|مبادرة|فرصة|برنامج)/);
  const section = start >= 0 ? text.slice(start, start + 900) : text;
  const status = windowStatusFromText(section);
  return status === 'مغلق' ? 'closed' : status === 'مفتوح' ? 'open' : 'unknown';
}
async function forEachLimit(items, limit, worker) {
  const values = [...items];
  let cursor = 0;
  await Promise.all(Array.from({length:Math.min(limit,values.length)}, async () => {
    while (cursor < values.length) await worker(values[cursor++]);
  }));
}
function ncnpCatalogLastPage(html, baseUrl) {
  let last=0;
  for(const match of html.matchAll(/<a\b[^>]*>/gi)){
    const href=attr(match[0],'href');
    if(!href)continue;
    try{
      const url=new URL(href,baseUrl);
      if(url.hostname.endsWith('ncnp.gov.sa')&&url.pathname==='/ar/products'){
        const page=Number(url.searchParams.get('page'));
        if(Number.isInteger(page)&&page>=0)last=Math.max(last,Math.min(page,100));
      }
    }catch{}
  }
  return last;
}
async function scanNcnpCatalog(source, prior, firstPage) {
  if(firstPage.notModified&&!prior.directoryMaxPage)firstPage=await fetchPage(source.url,{});
  const pageCount=firstPage.html?ncnpCatalogLastPage(firstPage.html,source.url):Number(prior.directoryMaxPage)||0;
  const indices=Array.from({length:pageCount+1},(_,index)=>index);
  const allLinks=[],errors=[];
  prior.directoryPages=prior.directoryPages||{};
  await forEachLimit(indices,2,async index=>{
    const url=new URL(source.url);url.searchParams.set('page',String(index));
    const pageState=index===0?prior:(prior.directoryPages[String(index)]||{});
    try{
      let page=index===0?firstPage:await fetchPage(url.href,pageState);
      if(page.notModified&&!Array.isArray(pageState.monitorLinks))page=await fetchPage(url.href,{});
      let found;
      if(page.notModified)found=pageState.monitorLinks||[];
      else{
        found=linksIn(page.html,page.finalUrl).filter(link=>isOpportunity(`${link.title} ${link.excerpt}`)).map(link=>({...link,sourcePageUrl:url.href}));
        pageState.monitorLinks=found;
        pageState.etag=page.etag;pageState.lastModified=page.lastModified;pageState.contentHash=digest(plain(page.html));
      }
      pageState.lastCheckedAt=new Date().toISOString();
      if(index===0){
        prior.monitorLinks=found;prior.etag=pageState.etag||'';prior.lastModified=pageState.lastModified||'';prior.contentHash=pageState.contentHash||'';
        prior.known=[...new Set([...(prior.known||[]),...found.map(link=>digest(`${link.url}|${link.title}`))])].slice(-500);
      }else prior.directoryPages[String(index)]=pageState;
      allLinks.push(...found);
    }catch(error){errors.push(`صفحة ${index+1}: ${errorMessage(error)}`);}
  });
  prior.directoryMaxPage=pageCount;prior.pagesChecked=indices.length;
  for(const key of Object.keys(prior.directoryPages))if(Number(key)>pageCount)delete prior.directoryPages[key];
  if(errors.length)throw new Error(`لم يكتمل دليل خدمات المركز الوطني (${errors.slice(0,3).join('؛ ')})`);
  return [...new Map(allLinks.map(link=>[`${link.url}|${link.title}`,link])).values()];
}
async function checkGrantList(state, source, links, srcState) {
  const category = source.id === 'asf-regular' ? 'regular' : 'targeted';
  const opportunities = links.filter(link => /منحة/.test(link.title) && new URL(link.url).pathname.includes(`/services/${category}-grant-products/`) && /\/\d+$/.test(new URL(link.url).pathname));
  const picked = opportunities.slice(0, 30);
  let discovered = 0;
  let index = 0;
  const workers = Array.from({length:3}, async () => {
    while (index < picked.length) {
      const link = picked[index++];
      try {
        srcState.grants = srcState.grants || {};
        const previous = srcState.grants[link.url] || {};
        const page = await fetchPage(link.url, previous.dateReader===DATE_READER?previous:{});
        const text = page.notModified ? '' : plain(page.html), closing = readDeadline(text);
        const status = page.notModified ? (previous.status || 'unknown') : currentStatus(text);
        srcState.grants[link.url] = {title:link.title,status,dateReader:DATE_READER,lastCheckedAt:new Date().toISOString(),etag:page.etag||previous.etag||'',lastModified:page.lastModified||previous.lastModified||''};
        if (page.notModified) touchOpportunity(state, source, link);
        if (!page.notModified && recordOpportunity(state, source, {...link,excerpt:text.slice(0,1000)}, {sourceUrl:link.url, currentOpen:true, windowStatus:status==='open'?'مفتوح':status==='closed'?'مغلق':'يحتاج تحقق', deadline:closing.deadline, deadlineHijri:closing.hijri, excerpt:`حالة الصفحة الرسمية: ${text.slice(0,440)}`, confidence:status==='open'?'حالة التقديم مفتوحة في صفحة الجهة':status==='closed'?'حالة التقديم مغلقة في صفحة الجهة':'حالة التقديم تحتاج تحققًا من صفحة الجهة',evidence:`صفحة المنحة الرسمية: ${status==='open'?'تظهر التقديم مفتوحًا':status==='closed'?'تظهر التقديم مغلقًا':'لم تحسم حالة التقديم'}.`,applicationMethod:'التقديم عبر صفحة المنحة الرسمية؛ تحقق من وجود زر أو نموذج التقديم داخلها.'})) discovered++;
      } catch (error) {
        srcState.grantErrors = srcState.grantErrors || [];
        srcState.grantErrors.push({url:link.url,error:errorMessage(error)});
      }
    }
  });
  await Promise.all(workers);
  return discovered;
}
async function inspectAnnouncement(source, link) {
  const sourceHost=new URL(source.url).hostname.replace(/^www\./,'');
  const announcementHost=new URL(link.url).hostname.replace(/^www\./,'');
  if(sourceHost!==announcementHost)return {excerpt:link.title,deadline:null,applicationUrl:null,windowStatus:'يحتاج تحقق',applicationMethod:'تحقق من الإعلان ورابط التقديم قبل الاعتماد.'};
  let page;
  try { page=await fetchPage(link.url); }
  catch { return {excerpt:link.title,deadline:null,applicationUrl:null,windowStatus:'يحتاج تحقق',applicationMethod:'تعذر فتح الإعلان؛ تحقق من الرابط وآلية التقديم يدويًا.'}; }
  const body=plain(page.html);
  const titleNeedle=link.title.slice(0,Math.min(35,link.title.length));
  const titlePositions=[];let cursor=-1;
  while((cursor=body.indexOf(titleNeedle,cursor+1))>=0)titlePositions.push(cursor);
  const detailed=dated=>titlePositions.find(position=>{const context=body.slice(position,position+1800);return /(?:المخصصة\s+لاستقبال\s+طلبات\s+المشاريع|المرحلة\s+الثانية|آخر\s*موعد|موعد\s+(?:الإغلاق|التقديم))/.test(context)&&dated(context);});
  const detailedPosition=detailed(context=>Boolean(extractDeadline(context)))??detailed(context=>convertHijri(context).from.size>0);
  const titlePos=detailedPosition??titlePositions[0]??-1;
  const statusText=titlePos>=0?body.slice(titlePos,titlePos+1800):'';
  const excerpt=titlePos>=0?body.slice(titlePos,titlePos+680):link.title;
  const {deadline,hijri:deadlineHijri}=readDeadline(statusText);
  const detailLinks=linksIn(page.html,page.finalUrl);
  let appLink=detailLinks.find(item=>/(?:منصة المنح|بوابة المنح|ابدأ الخدمة|رابط التقديم|تقديم الطلب|تسجيل الدخول)/.test(item.title)&&item.url!==link.url)
    || detailLinks.find(item=>/(?:منح|تقديم|طلبات)/.test(item.title)&&item.url!==link.url&&new URL(item.url).hostname!==new URL(page.finalUrl).hostname);
  if(!appLink&&/(?:جائزة|مسابقة)/.test(link.title)){
    const contestPortal=detailLinks.find(item=>{try{return /(?:award|contest|competition|yoaward)/i.test(new URL(item.url).hostname)&&new URL(item.url).hostname!==new URL(page.finalUrl).hostname;}catch{return false;}});
    if(contestPortal){
      appLink=contestPortal;
      try{
        const portal=await fetchPage(contestPortal.url);
        const entityTrack=linksIn(portal.html,portal.finalUrl).find(item=>/(?:الكيانات|تقدم\s+للمسار)/.test(item.title)&&/(?:\/tracks\/|\/apply(?:\/|$))/i.test(new URL(item.url).pathname));
        if(entityTrack)appLink=entityTrack;
      }catch{}
    }
  }
  const windowStatus=isExpired(deadline)?'مغلق':!deadline&&hasHijriOnlyDeadline(statusText)?'يحتاج تحقق':windowStatusFromText(statusText);
  const email=statusText.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0];
  const mailCue=/(?:التقديم|إرسال|ترسل|تُرسل|يرسل الطلب|عبر البريد|بريد إلكتروني)/.test(statusText);
  const acceptedOrganizationsOnly=/(?:الجهات المقبولة|للجهات المقبولة|الجهات المعتمدة)/.test(statusText)&&/(?:منصة|بوابة)/.test(statusText);
  const applicationMethod=acceptedOrganizationsOnly?'الإعلان يذكر رفع المشاركات عبر المنصة للجهات المقبولة فقط؛ تحقق من قبول جمعية قلبي وإمكانية التقديم الأولي قبل اعتبار الموعد فرصة متاحة لها.':appLink?'التقديم عبر رابط أو بوابة إلكترونية مذكورة في الإعلان.':email&&mailCue?`الإعلان يذكر التقديم بالبريد: ${email}`:mailCue?'الإعلان يشير إلى إرسال الطلب؛ وسيلة الإرسال تحتاج تحققًا.':'آلية التقديم غير محددة في الإعلان؛ راجع المصدر الرسمي.';
  return {excerpt,deadline,deadlineHijri,applicationUrl:appLink?.url||null,windowStatus,applicationMethod};
}
/** Appends the outcome of one source check to its log (kept with the monitor state). */
function recordCheck(prior, {ok, startedAt, error=null, robotsBlocked=false}) {
  const at = new Date().toISOString();
  prior.lastAttemptAt = at;
  prior.lastResult = ok ? 'success' : robotsBlocked ? 'blocked-by-robots' : 'error';
  if (ok) { prior.lastSuccessAt = at; prior.consecutiveFailures = 0; prior.nextRetryAt = null; }
  else prior.consecutiveFailures = (Number(prior.consecutiveFailures) || 0) + 1;
  const partial = Array.isArray(prior.grantErrors) ? prior.grantErrors.length : 0;
  prior.checkHistory = [{ at, ok, result: prior.lastResult, durationMs: Date.now() - startedAt, error: ok ? (partial ? `تعذر فتح ${partial} من صفحات المنح الفرعية` : null) : String(error || '').slice(0, 300) }, ...(prior.checkHistory || [])].slice(0, SOURCE_HISTORY_LIMIT);
}
let running = false;
let restoring = false;
let retryTimer = null;
/**
 * Runs a scan. Returns { started:false, reason } when a scan or restore is
 * already in progress so callers can tell the team instead of failing silently.
 */
async function runMonitor(sourceIds=null, options={}) {
  if (running) return {started:false, reason:'running'};
  if (restoring) return {started:false, reason:'restoring'};
  running = true;
  const startedAt = Date.now();
  // One scan at a time across processes (a deploy runs the old and new instance side by side for a moment).
  try { const ran = await store().withLock('radar-monitor-scan', async () => { await scan(sourceIds, options); return true; }); if (!ran) { log.info('monitor_run_skipped', { reason: 'another_process_scanning' }); running = false; return { started: false, reason: 'running' }; } }
  catch (error) {
    log.error('monitor_run_failed', {error});
    try { const state = await readState(); state.status = {...state.status, running:false, lastRunAt:new Date().toISOString(), error:errorMessage(error)}; await writeState(state); } catch {}
  } finally { running = false; }
  try { await scheduleRetries(); } catch (error) { log.error('monitor_retry_schedule_failed', {error}); }
  try { const state = await readState(), status = options.directoryOnly ? {...state.status?.directoryRun, scanScope:'directory'} : state.status; log.info('monitor_run_finished', {scope:status.scanScope, scanned:status.scanned, succeeded:status.succeeded, failed:status.failed, discovered:status.discovered, durationMs:Date.now()-startedAt}); } catch {}
  return {started:true};
}
/**
 * Failed sources (network/HTTP errors, not robots.txt refusals) are retried
 * automatically with growing delays; after the last attempt they wait for the
 * next scheduled scan or a manual retry. A failure is never shown as "no opportunities".
 */
async function scheduleRetries(now = Date.now()) {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  const state = await readState();
  const due = [];
  let changed = false;
  for (const [id, prior] of Object.entries(state.sources || {})) {
    const failures = Number(prior.consecutiveFailures) || 0;
    // Directory sites wait for their tier's next slot instead of extra retries (keeps every run bounded).
    if (prior.tier) { if (prior.nextRetryAt) { prior.nextRetryAt = null; changed = true; } continue; }
    if (prior.lastResult !== 'error' || failures < 1 || failures > RETRY_DELAYS_MIN.length) { if (prior.nextRetryAt) { prior.nextRetryAt = null; changed = true; } continue; }
    const at = Date.parse(prior.lastAttemptAt || '') + RETRY_DELAYS_MIN[failures - 1] * 60000;
    const next = new Date(Math.max(at, now + 60000)).toISOString();
    if (prior.nextRetryAt !== next) { prior.nextRetryAt = next; changed = true; }
    due.push({ id, at: Date.parse(next) });
  }
  if (changed) await writeState(state);
  if (!due.length || process.env.MONITOR_DISABLED === '1') return due;
  const first = Math.min(...due.map(item => item.at));
  const ids = due.filter(item => item.at - first < 5 * 60000).map(item => item.id);
  retryTimer = setTimeout(() => { retryTimer = null; runMonitor(ids).catch(error => log.error('monitor_retry_failed', {error})); }, Math.max(1000, first - Date.now()));
  retryTimer.unref?.();
  return due;
}
async function scan(sourceIds=null, {directoryOnly=false, now=Date.now()}={}) {
  const selectedOnly=Array.isArray(sourceIds)&&sourceIds.length>0;
  const scope=selectedOnly?'selected':directoryOnly?'directory':'all';
  const state = await readState(), lastRunBefore = state.status?.lastRunAt || null;
  // A directory-only run reports under status.directoryRun, so the last full scan's figures stay visible.
  const put=(patch,replace=false)=>{
    if(directoryOnly)state.status={...state.status,directoryRun:{...(replace?{}:state.status?.directoryRun||{}),...patch}};
    else state.status=replace?{...patch,...(state.status?.directoryRun?{directoryRun:state.status.directoryRun}:{})}:{...state.status,...patch};
  };
  if (state.ruleVersion !== RULE_VERSION) {
    state.opportunities = state.opportunities || {};
    for (const item of Object.values(state.opportunities)) {
      if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع'))item.excerpt=cleanCatalogExcerpt(item.excerpt||'',item.title||'');
      if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع')){
        if(item.applicationUrl&&item.applicationUrl===item.opportunityUrl&&!/^mailto:/i.test(item.applicationUrl))item.applicationUrl=null;
        if(/\/CMS_Portal\/PagePreview/i.test(item.opportunityUrl||'')&&item.sourceUrl)item.opportunityUrl=item.sourceUrl;
        if(!item.applicationUrl)item.applicationMethod='دليل الخدمات يعرض تفاصيل العرض ولا يثبت وجود نموذج تقديم مباشر؛ راجع مقدم الخدمة لتأكيد طريقة الاستفادة والتوافر.';
      }
      item.windowStatus ||= (isExpired(item.deadline)?'مغلق':windowStatusFromText(`${item.title||''} ${item.excerpt||''}`));
      item.applicationMethod ||= item.applicationUrl?'التقديم عبر رابط إلكتروني مسجل؛ تحقق من أن الرابط ما زال يعمل.':'آلية التقديم غير محددة؛ راجع الإعلان أو المصدر الرسمي.';
    }
    for (const value of Object.values(state.sources||{})) { value.known=[]; delete value.etag; delete value.lastModified; delete value.directoryPages; delete value.directoryMaxPage; delete value.pagesChecked; value.grants={}; }
    state.ruleVersion=RULE_VERSION;
  }
  put({running:true, error:null, scanned:0, succeeded:0, failed:0, discovered:0, scanScope:scope});
  await writeState(state);
  let allSources,totalSources;
  try {
    const availableSources=await sources();
    const automaticSources=availableSources.filter(source=>!source.manualOnly);
    totalSources=automaticSources.length;
    if(selectedOnly&&availableSources.some(source=>sourceIds.includes(source.id)&&source.manualOnly))throw new Error('هذا المصدر مضبوط للمراجعة اليدوية ولا يقبل الفحص الآلي.');
    // Directory funders: only the bounded batch that is due (see selectDirectoryBatch).
    const due=new Set(directory.selectDirectoryBatch(automaticSources.filter(source=>source.tier),state.sources,{now,cycleMs:INTERVAL_MS,batch:DIRECTORY_BATCH}));
    allSources=selectedOnly?automaticSources.filter(source=>sourceIds.includes(source.id)):automaticSources.filter(source=>source.tier?due.has(source.id):!directoryOnly);
    if(directoryOnly&&!allSources.length){put({running:false,lastRunAt:new Date().toISOString(),scanned:0,succeeded:0,failed:0,discovered:0,error:null});await writeState(state);running=false;return;}
    if(!allSources.length)throw new Error('لم يتم تحديد مصدر مراقبة آلي صالح لإعادة الفحص.');
    put({scanned:allSources.length,totalSources,succeeded:0,failed:0,discovered:0});
    await writeState(state);
  }
  catch (error) {
    put({running:false,lastRunAt:new Date().toISOString(),error:String(error.message||error)});
    await writeState(state); running=false; return;
  }
  let succeeded=0, failed=0, discovered=0, cursor=0;
  let progressWrite=Promise.resolve();
  const saveProgress=()=>{put({running:true,scanned:allSources.length,totalSources,succeeded,failed,discovered,scanScope:scope});progressWrite=progressWrite.then(()=>writeState(state));return progressWrite;};
  const workers = Array.from({length:3}, async () => {
    while (cursor < allSources.length) {
      const source = allSources[cursor++];
      const prior = state.sources[source.id] || {known:[]};
      if(source.tier){prior.tier=source.tier;prior.donorId=source.donorId;}else{delete prior.tier;delete prior.donorId;}
      const startedAt = Date.now();
      prior.grantErrors = [];
      if (prior.url && prior.url !== source.url) {
        prior.known=[]; prior.monitorLinks=[]; prior.grantLinks=[];
        prior.etag=''; prior.lastModified=''; prior.contentHash='';
        // Another page: its first check is a baseline, not a change against the old page's text.
        delete prior.relevantHash; delete prior.relevantText;
      }
      try {
        if(source.id==='asf-calendar'){
          const page=await fetchPage(source.url,{}),links=linksIn(page.html,page.finalUrl).map(link=>({...link,year:Number((`${link.title} ${link.url}`).match(/20\d{2}/)?.[0]||0)})).filter(link=>link.year&&/(?:تقويم\s*المنح|grants_calendar)/i.test(`${link.title} ${link.url}`)&&/\.pdf(?:$|[?#])/i.test(link.url)).sort((a,b)=>b.year-a.year);
          if(!links.length)throw new Error('لم يظهر رابط ملف تقويم منح مؤرخ في صفحة الصندوق الرسمية.');
          const latest=links[0],previousYear=Number(prior.calendarYear)||0,previousUrl=prior.calendarUrl||'',calendarChanged=previousYear>0&&(latest.year>previousYear||latest.year===previousYear&&latest.url!==previousUrl);
          if(calendarChanged){
            const title=`تقويم منح صندوق دعم الجمعيات · ${latest.year}`;
            const excerpt=`نشر الصندوق تقويم المنح الرسمي لعام ${latest.year}. افتح الملف وحدد المنح الملائمة لمشاريع قلبي، ثم سجّل فترة التقديم من التقويم وصفحة المنتج.`;
            const applicationMethod='افتح تقويم المنح الرسمي، ثم طابق كل فترة مع صفحة المنحة في بوابة الصندوق. سجّل تاريخ البداية والإغلاق وآلية التقديم في بطاقة المنحة، ولا تعتبر نشر التقويم إعلانًا بأن جميع المنح مفتوحة.';
            const discoveredNow=recordOpportunity(state,source,{title,url:latest.url,excerpt},{sourceUrl:page.finalUrl,opportunityUrl:latest.url,windowStatus:'يحتاج تحقق',noDeadline:true,applicationMethod,requirements:'استخرج فترة التقديم لكل منحة من التقويم، ثم راجع شروط الأهلية والمتطلبات ورابط التقديم في صفحة المنتج الرسمية.',eligibility:'تختلف الأهلية حسب المنحة؛ راجع صفحة المنتج الرسمية قبل ربطها بمشروع أو احتياج لقلبي.',excerpt,confidence:'مصدر رسمي: تقويم صندوق دعم الجمعيات',evidence:`رُصد رابط تقويم رسمي جديد لعام ${latest.year} مقارنةً بآخر تقويم مسجل (${previousYear}).`});
            if(discoveredNow)discovered++;
          }
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;prior.calendarYear=latest.year;prior.calendarUrl=latest.url;prior.calendarLinks=links.map(({title,url,year})=>({title,url,year}));prior.contentHash=digest(plain(page.html));
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.id==='spsc-patient-safety-award'){
          const page=await fetchPage(source.url,{}),text=plain(page.html);
          const openingCue=text.match(/(?:سيتم\s+فتح\s+التقديم|فتح\s+التقديم)[^.!؟]{0,180}/),openingDate=extractDeadline(openingCue?.[0]||'');
          const portalLink=linksIn(page.html,page.finalUrl).find(link=>{try{return new URL(link.url).hostname==='award.spsc.gov.sa';}catch{return false;}});
          const portalUrl=portalLink?.url||'https://award.spsc.gov.sa/Default.aspx';
          const openingNote=openingDate?`يفتح التقديم للنسخة التاسعة في ${openingDate}`:'تاريخ فتح النسخة القادمة يحتاج مراجعة المصدر';
          const itemTitle='الجائزة الوطنية لسلامة المرضى · النسخة التاسعة';
          const requirements='مشروع منفذ ومبتكر في أحد مسارات سلامة المرضى؛ غير فائز سابقًا بالجائزة؛ يوضح أثرًا قابلًا للقياس وأدلة داعمة؛ يشمل قيادة وتعاونًا مهنيًا ونهجًا لتحسين الجودة. يمكن للمنظمات المجتمعية التقديم بالعربية مع احتمال طلب ترجمة.';
          const eligibility='تستهدف الجائزة القطاعات الصحية في المملكة، وتشمل مشاريع المؤسسات المجتمعية؛ يجب أن يكون المشروع متعلقًا بمسار رسمي وسلامة المرضى، لا عملًا روتينيًا يوميًا.';
          const applicationMethod=`${openingNote} عبر بوابة الجائزة الرسمية. الصفحة الحالية لا تعلن موعد الإغلاق، وتعرض البوابة النسخة السابقة؛ تحقق من ظهور النسخة التاسعة وحالة التقديم والموعد النهائي عند الفتح.`;
          const excerpt=`${openingNote}. لا تعلن الصفحة موعد الإغلاق حتى الآن. يلزم مشروع سلامة مرضى منفذ ونتائج قابلة للقياس؛ الجائزة تقدير لمشروع وليست منحة مالية معلنة.`;
          const discoveredNow=recordOpportunity(state,source,{title:itemTitle,url:page.finalUrl,excerpt},{sourceUrl:page.finalUrl,opportunityUrl:page.finalUrl,applicationUrl:portalUrl,windowStatus:'يحتاج تحقق',noDeadline:true,applicationMethod,eligibility,requirements,excerpt,confidence:'إعلان رسمي: المركز السعودي لسلامة المرضى',evidence:'المصدر الرسمي يعلن موعد فتح النسخة التاسعة، ويشترط مشروعًا منفذًا وأدلة على تحسين سلامة المرضى؛ تحقق من صفحة الجائزة عند الفتح.'});
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;prior.openingDate=openingDate||null;prior.portalUrl=portalUrl;prior.contentHash=digest(text);
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;if(discoveredNow)discovered++;await saveProgress();continue;
        }
        if(source.kind==='donation-license'){
          const page=await fetchPage(source.url,{}),text=normalizedDigits(plain(page.html)).replace(/(\d)\s*-\s*(\d)/g,'$1-$2');
          const expiryCue=text.match(/تاريخ\s*(?:الانتهاء|الإنتهاء)[^0-9]{0,80}((?:20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-20\d{2}))/);
          const expiryDate=expiryCue?extractDeadline(expiryCue[1]):null;
          if(!expiryDate)throw new Error('تعذر قراءة تاريخ انتهاء التصريح من صفحة المركز الوطني.');
          const expired=isPastDeadline(expiryDate);
          const explicitStatus=text.match(/حالة\s*الترخيص[^|:]{0,30}[|:]\s*([^|.،؛]{1,32})/);
          const permitStatus=explicitStatus&&/منته/i.test(explicitStatus[1])?'منتهٍ':explicitStatus&&/ساري|فعال/i.test(explicitStatus[1])?'ساري':expired?'منتهٍ بحسب تاريخ الانتهاء':'ساري بحسب تاريخ الانتهاء';
          const reportCue=source.id==='qalbi-permit-main'?text.match(/حالة\s*التقارير\s*(متأخرة|متأخر|محدثة|محدث|مكتملة|مكتمل|غير محدثة|غير مكتملة)/):null;
          const permitReportsStatus=reportCue&&/متأخر|غير محدث|غير مكتمل/i.test(reportCue[1])?'متأخرة':reportCue&&/محدث|مكتمل/i.test(reportCue[1])?'محدثة':source.id==='qalbi-permit-main'?'غير محسومة':'غير متاح';
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;prior.permitStatus=permitStatus;prior.permitExpiryDate=expiryDate;prior.permitReportsStatus=permitReportsStatus;prior.contentHash=digest(`${permitStatus}|${expiryDate}|${permitReportsStatus}`);
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.kind==='news-watch'){
          const {items:watches,next}=newsWatch.batch(source.watch||[],Number(prior.newsCursor)||0);
          let kept=0,searched=0,xNote='';
          // Why items were dropped, and the near misses (the funder named, no grant cue) for the team to read: a filter
          // that is too strict shows here instead of losing opportunities silently.
          const dropped={},nearMisses=[];
          for(const watch of watches){
            const page=await fetchPage(newsWatch.bingUrl(newsWatch.query(watch)),{});searched++;
            const items=newsWatch.parseRss(page.html);
            for(const item of items){const why=newsWatch.dropReason(item,watch);if(!why)continue;dropped[why]=(dropped[why]||0)+1;if(why==='no-cue')nearMisses.push({title:item.title.slice(0,200),url:item.url,funder:watch.name,published:item.published,outlet:item.outlet||''});}
            for(const item of items.filter(item=>newsWatch.relevant(item,watch))){
              const o=newsWatch.toOpportunity(item,watch);
              if(recordOpportunity(state,{...source,name:o.sourceName},o.link,o.extra))discovered++;
              kept++;
            }
          }
          if(process.env.X_BEARER_TOKEN){
            try{
              const url=`https://api.x.com/2/tweets/search/recent?max_results=50&tweet.fields=created_at,author_id&expansions=author_id&user.fields=username&query=${encodeURIComponent(newsWatch.xQuery(watches))}`;
              const response=await fetcher.politeFetch(url,{headers:{authorization:`Bearer ${process.env.X_BEARER_TOKEN}`}},{checkRobots:false,timeoutMs:FETCH_TIMEOUT_MS});
              if(!response.ok)throw new Error(`X API HTTP ${response.status}`);
              for(const item of newsWatch.parseX(await response.json())){
                const watch=watches.find(w=>newsWatch.fold(item.description).includes(newsWatch.fold(w.name)));
                if(!watch||!newsWatch.relevant(item,watch))continue;
                const o=newsWatch.toOpportunity(item,watch,'x');
                if(recordOpportunity(state,{...source,name:o.sourceName},o.link,o.extra))discovered++;
                kept++;
              }
              xNote='منصة إكس مفعّلة';
            }catch(error){xNote=`تعذر فحص منصة إكس: ${plainError(errorMessage(error))}`;}
          }else xNote='منصة إكس غير مفعّلة: تحتاج اشتراكًا مدفوعًا يضيفه مسؤول المنصة';
          const seenMiss=new Set();prior.newsNearMisses=[...nearMisses,...(prior.newsNearMisses||[])].filter(m=>!seenMiss.has(m.url)&&seenMiss.add(m.url)&&Date.now()-Date.parse(m.published)<45*86400000).sort((a,b)=>Date.parse(b.published)-Date.parse(a.published)).slice(0,12);prior.newsDropped=dropped;
          prior.newsCursor=next;prior.newsSearched=searched;prior.newsKept=kept;prior.newsWatchCount=(source.watch||[]).length;prior.xNote=xNote;
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;
          log.info('news_watch_checked',{searched,kept,dropped,nearMisses:nearMisses.length,watching:(source.watch||[]).length,x:Boolean(process.env.X_BEARER_TOKEN)});
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.kind==='grant-announcements'){
          const pages=cycles.parseSitemap((await fetchPage(source.url,{})).html);
          if(!pages.length)throw new Error('لم تظهر صفحات إعلانات في خريطة الموقع؛ قد يكون عنوانها تغيّر.');
          state.cycles=state.cycles||{};
          const today=riyadhDate();let read=0,unreadable=0,lastError=null;
          for(const page of cycles.due(pages,state.cycles,today)){
            let round;
            // One page that fails stays due and is read on the next run; it does not hide the others.
            try{round=cycles.parseAnnouncement((await fetchPage(page.url,{})).html,page);}catch(error){lastError=error;continue;}
            read++;
            const checkedAt=new Date().toISOString();
            if(!round){unreadable++;state.cycles[page.id]={...(state.cycles[page.id]||{id:page.id,unreadable:true}),checkedAt};continue;}
            state.cycles[page.id]={...round,checkedAt};
            if(round.to<today||cycles.isSkipped(page.url))continue;
            const excerpt=`${round.tracks?`المسارات: ${round.tracks}. `:''}${round.text}`.slice(0,500);
            // The closing date is part of the title, so next year's round of the same funder is a new opportunity.
            if(recordOpportunity(state,{...source,name:round.funder},{title:`${round.title} · تغلق ${round.to}`,url:page.url,excerpt},{currentOpen:true,opportunityUrl:page.url,sourceUrl:page.url,applicationUrl:round.url||null,deadline:round.to,windowStatus:'يحتاج تحقق',excerpt,openingDate:round.from,publishedOn:round.from,applicationMethod:round.url?'التقديم عبر رابط الجهة في الإعلان؛ تحقق من الموعد في موقعها أو بوابتها.':'لا رابط تقديم في الإعلان؛ راجع موقع الجهة.',confidence:'إعلان منشور في موقع المناسب',evidence:`يفتح في ${round.from} ويغلق في ${round.to} بحسب الإعلان؛ لم تؤكده الجهة بعد.`}))discovered++;
          }
          if(lastError&&!read)throw lastError;
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;
          log.info('grant_announcements_checked',{pages:pages.length,read,unreadable,failed:Boolean(lastError)});
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.kind.startsWith('hub-')){
          const today=riyadhDate();
          const hub=await hubs.readHub(source,{fetchPage:url=>fetchPage(url,{}),fetchBytes,known:prior.hubRead||{},today});
          const current=new Set(hub.calls.map(call=>canonicalUrl(call.url))),closed=new Set(hub.closed.map(canonicalUrl));
          for(const call of hub.calls){
            const o=hubs.toOpportunity(call,source);
            if(recordOpportunity(state,{...source,name:o.name},o.link,o.extra))discovered++;
          }
          // A call without a date is over when its page says so, and unknown again once the page stops listing it.
          for(const item of Object.values(state.opportunities)){
            const url=canonicalUrl(item.opportunityUrl);
            if(item.sourceId!==source.id||item.deadline||current.has(url))continue;
            if(closed.has(url))item.windowStatus='مغلق';else if(item.windowStatus==='مفتوح'&&!hub.failed)item.windowStatus='يحتاج تحقق';
          }
          if(source.kind==='hub-circulars')prior.hubRead=hub.known;
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;
          log.info('grant_hub_checked',{source:source.id,listed:hub.listed,current:hub.calls.length,failed:hub.failed});
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.kind==='store-catalog'){
          prior.catalogSnapshot=await scanQalbiStoreCatalog();
          prior.lastCheckedAt=prior.catalogSnapshot.checkedAt;
          prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;
          recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        // A page read before Hijri dates were understood is read once more, even if it has not changed.
        let page = await fetchPage(source.url, prior.dateReader===DATE_READER?prior:{});
        let links;
        if(source.id==='ncnp-products'){
          links=await scanNcnpCatalog(source,prior,page);prior.dateReader=DATE_READER;
        }else{
          if (page.notModified && !Array.isArray(prior.monitorLinks)) page = await fetchPage(source.url, {});
          if (!page.notModified) {
          const html = page.html;
          const blocked = pageLooksBlocked(html);
          if (blocked) throw Object.assign(new Error(`${blocked}؛ افتحها يدويًا وتحقق من الإعلانات.`), { pageBlocked: true });
          const pageLinks = linksIn(html, page.finalUrl);
          if (source.kind === 'website' || source.kind === 'grant-list') noteChange(state, source, prior, html, candidateLinks(pageLinks));
          const own = source.kind === 'website' ? pageAnnouncement(html) : null;
          if (own) {
            const { deadline, hijri: deadlineHijri } = readDeadline(own.text);
            const appLink = pageLinks.find(link => /(?:بوابة المنح|منصة المنح|رابط التسجيل|رابط التقديم|تسجيل جهة)/.test(link.title) && link.url !== page.finalUrl);
            const urlInText = own.text.match(/https?:\/\/[^\s"'<>،]+/)?.[0] || null;
            if (recordOpportunity(state, source, { title: own.title, url: page.finalUrl, excerpt: own.excerpt }, { currentOpen: true, sourceUrl: source.url, opportunityUrl: page.finalUrl, deadline, deadlineHijri, applicationUrl: urlInText || appLink?.url || null, windowStatus: isExpired(deadline) ? 'مغلق' : windowStatusFromText(own.text), excerpt: own.excerpt, publishedOn: own.publishedOn, evidence: 'الصفحة الرسمية نفسها إعلان عن منح أو تسجيل في بوابة منح.' })) discovered++;
          }
          const knownItems = [...(prior.known||[]), ...pageLinks.map(link=>digest(`${link.url}|${link.title}`))];
          prior.known = [...new Set(knownItems)].slice(-500);
          prior.monitorLinks = candidateLinks(pageLinks).map(({title,url,excerpt})=>({title,url,excerpt})).slice(0,150);
          if (source.kind === 'grant-list') prior.grantLinks = pageLinks.filter(link=>/منحة/.test(link.title) && /\/services\/(?:regular|targeted)-grant-products\//.test(new URL(link.url).pathname) && /\/\d+$/.test(new URL(link.url).pathname)).map(({title,url,excerpt})=>({title,url,excerpt})).slice(0,60);
          links = prior.monitorLinks;
          prior.contentHash = digest(plain(html));
          prior.etag = page.etag; prior.lastModified = page.lastModified; prior.dateReader = DATE_READER;
          } else {
            links = prior.monitorLinks || [];
            if (source.kind === 'grant-list') links = [...links, ...(prior.grantLinks || [])];
          }
        }
        const unique = [...new Map(links.map(link=>[`${link.url}|${link.title}`,link])).values()];
        await forEachLimit(unique,2,async link=>{
          if (source.kind === 'grant-list' && prior.grantLinks?.some(item=>item.url===link.url)) return;
          const candidate=await inspectAnnouncement(source,link);
          const id=digest(`${source.id}|${link.url}|${link.title}`);
          const catalogCta=source.id==='ncnp-products'&&/(?:ابدأ\s+الخدمة|تقدم\s+(?:بطلبك|الآن)|اطلب\s+الخدمة)/.test(link.excerpt||'');
          const catalogEmail=catalogCta&&/^mailto:/i.test(link.url);
          const applicationUrl=catalogEmail?link.url:(catalogCta?null:candidate.applicationUrl);
          const applicationMethod=catalogCta?(catalogEmail?`تواصل مع مقدم الخدمة عبر البريد ${link.url.slice(7)}، ثم تحقق من صلاحية العرض.`:'دليل الخدمات يعرض تفاصيل العرض ولا يثبت وجود نموذج تقديم مباشر؛ راجع مقدم الخدمة لتأكيد طريقة الاستفادة والتوافر.') : candidate.applicationMethod;
          const opportunityUrl=catalogCta&&/\/CMS_Portal\/PagePreview/i.test(link.url)?(link.sourcePageUrl||source.url):link.url;
          const evidenceExcerpt=catalogCta?link.excerpt:(candidate.excerpt||link.excerpt);
          const closing=catalogCta?readDeadline(evidenceExcerpt):{deadline:candidate.deadline,hijri:candidate.deadlineHijri},catalogDeadline=closing.deadline;
          const catalogStatus=catalogCta&&catalogDeadline&&isExpired(catalogDeadline)?'مغلق':candidate.windowStatus;
          if (recordOpportunity(state, {...source}, {...link,excerpt:evidenceExcerpt}, {currentOpen:true,noDeadline:catalogCta,sourceUrl:link.sourcePageUrl||source.url,opportunityUrl,deadline:catalogDeadline,deadlineHijri:closing.hijri,applicationUrl,applicationMethod,windowStatus:catalogStatus,excerpt:evidenceExcerpt,benefitType:link.benefitType,serviceCategory:link.serviceCategory,confidence:catalogCta?'دليل خدمات ممكني القطاع — تحقق من صلاحية العرض':'مرصود آليًا',evidence:catalogCta?'خدمة مجانية أو بخصم مدرجة في دليل المركز الوطني لخدمات ممكني القطاع غير الربحي؛ تحقق من السعر والتوافر لدى مقدم الخدمة.':undefined})) discovered++;
        });
        if (source.kind === 'grant-list') discovered+=await checkGrantList(state, source, prior.grantLinks || [], prior);
        prior.lastCheckedAt=new Date().toISOString(); prior.lastError=null; prior.kind=source.kind;
        prior.name=source.name; prior.url=source.url;
        recordCheck(prior,{ok:true,startedAt});state.sources[source.id]=prior; succeeded++; await saveProgress();
      } catch (error) {
        prior.lastCheckedAt=new Date().toISOString(); prior.lastError=errorMessage(error);
        recordCheck(prior,{ok:false,startedAt,error:prior.lastError,robotsBlocked:!!error.robotsBlocked});
        if(error.pageBlocked)prior.lastResult='page-blocked';
        // A priority source that fails twice in a row is told to the team once per streak (not on every retry).
        if(source.priority&&prior.consecutiveFailures===2){try{sourceFailureHandler?.({id:source.id,name:source.name,url:source.url,error:prior.lastError,failures:prior.consecutiveFailures});}catch(e){log.error('source_failure_handler_failed',{error:e});}}
        prior.name=source.name; prior.url=source.url; prior.kind=source.kind;
        state.sources[source.id]=prior; failed++; await saveProgress();
        // Names the failing page (public URL host and path only, no query) so the team can see which source to fix.
        let where=''; try { const u=new URL(source.url); where=u.host+u.pathname.slice(0,80); } catch {}
        log.warn('monitor_source_failed', {sourceId:source.id, where, code:error?.cause?.code||error?.code||(error?.status?`HTTP ${error.status}`:null), reason:String(prior.lastError).slice(0,160), robotsBlocked:!!error.robotsBlocked, failures:Number(prior.consecutiveFailures)||0});
      }
    }
  });
  try {
    await Promise.all(workers);
    const now = new Date();
    if(directoryOnly)put({running:false,lastRunAt:now.toISOString(),scanned:allSources.length,succeeded,failed,discovered,error:null});
    else put({running:false,lastRunAt:now.toISOString(),nextRunAt:selectedOnly&&state.status.nextRunAt?state.status.nextRunAt:new Date(now.getTime()+INTERVAL_MS).toISOString(),scanned:allSources.length,totalSources,succeeded,failed,discovered,scanScope:scope,error:null,
      // Checking a few chosen sources must not count as the night's full scan.
      lastFullRunAt:selectedOnly?(state.status.lastFullRunAt===undefined?lastRunBefore:state.status.lastFullRunAt):now.toISOString()},true);
    await writeState(state);
  } catch (error) {
    put(directoryOnly?{running:false,lastRunAt:new Date().toISOString(),error:errorMessage(error)}:{running:false,lastRunAt:new Date().toISOString(),nextRunAt:new Date(Date.now()+INTERVAL_MS).toISOString(),...(selectedOnly?{}:{lastFullRunAt:new Date().toISOString()}),error:errorMessage(error)});
    await writeState(state);
  } finally { running=false; }
}
async function resetStaleRunningFlag() {
  // A process restart during a scan would otherwise leave "running" set forever.
  const state = await readState();
  if (state.status?.running && !running) { state.status = {...state.status, running:false, error:state.status.error||'توقف الفحص السابق قبل اكتماله (إعادة تشغيل الخادم)؛ سيُعاد الفحص.'}; await writeState(state); }
  if (state.status?.directoryRun?.running && !running) { state.status = {...state.status, directoryRun:{...state.status.directoryRun, running:false}}; await writeState(state); }
}
// Scheduled scans run at night in Riyadh (00:00-06:00), out of working hours, so the team never shares the server
// with a scan. A scan asked for from the page («افحص الآن») still runs at once.
const NIGHT_START = 0, NIGHT_END = 6, TICK_MS = 60 * 60 * 1000;
const riyadhHour = (now = Date.now()) => new Date(now + 3 * 3600_000).getUTCHours();
const isNight = (now = Date.now()) => { const h = riyadhHour(now); return h >= NIGHT_START && h < NIGHT_END; };
// Full scan once a night (when the last one is older than 20 hours); the directory batch every night hour after it.
async function nightTick(now = Date.now(), run = runMonitor) {
  if (!isNight(now)) return 'day';
  const { lastFullRunAt, lastRunAt } = (await readState()).status || {}, last = Date.parse((lastFullRunAt === undefined ? lastRunAt : lastFullRunAt) || '') || 0;
  if (now - last > 20 * 3600_000) { await run(); return 'full'; }
  await run(null, { directoryOnly: true }); return 'directory';
}
// Pages where calls appear first are also read by day, every few hours: one request or a few each, so the team's
// work is not slowed. Funders' sites keep to the night.
const DAY_SCAN_MS = Math.max(1, Number(process.env.MONITOR_DAY_SCAN_HOURS) || 2) * 60 * 60 * 1000;
async function dayTick(now = Date.now(), run = runMonitor) {
  const hour = riyadhHour(now);
  if (isNight(now) || hour >= 23) return 'night';
  const ids = [ANNOUNCEMENTS_ID, ...hubs.activeHubs().map(h => h.id)], sources = (await readState()).sources;
  const last = Math.max(0, ...ids.map(id => Date.parse(sources[id]?.lastAttemptAt || '') || 0));
  if (now - last < DAY_SCAN_MS - 10 * 60_000) return 'recent';
  await run(ids); return 'announcements';
}
function start() {
  resetStaleRunningFlag().catch(error => log.error('monitor_state_reset_failed', {error}));
  // The first start with these sources reads the open announcements at once instead of waiting for the night.
  setTimeout(() => { readState().then(state => { const first = [...(state.cycles ? [] : [ANNOUNCEMENTS_ID]), ...hubs.activeHubs().map(h => h.id).filter(id => !state.sources[id])]; return first.length ? runMonitor(first) : null; }).catch(error => log.error('monitor_run_failed', {error})); }, 60_000).unref();
  setInterval(() => { nightTick().then(slot => slot === 'day' ? dayTick() : null).catch(error=>log.error('monitor_run_failed',{error})); }, TICK_MS).unref();
}
/** Rounds read from the announcements page since the bundled log. */
async function getCycles() { return (await readState()).cycles || {}; }
async function getOpportunities() {
  const state = await readState(),rounds=cycles.allRounds(state.cycles||{});
  return (await publishedOpportunities(state)).map(enrichQalbiFit).map(item=>String(item.confidence||'').includes('دليل خدمات')||item.summary?item:{...item,regionFit:cycles.regionOf({funder:item.sourceName,page:item.opportunityUrl,region:item.region},rounds),announcedOn:hubs.isAnnouncer(item)&&item.sourceId!=='news-watch'?hubs.siteName(item):''})
    .sort((a,b)=>(['مفتوح','يحتاج تحقق','موسمي','مغلق'].indexOf(a.windowStatus||'يحتاج تحقق')-['مفتوح','يحتاج تحقق','موسمي','مغلق'].indexOf(b.windowStatus||'يحتاج تحقق'))||(a.fitPriority??9)-(b.fitPriority??9)||String(b.lastSeen||'').localeCompare(String(a.lastSeen||'')));
}
const OTHER_ILLNESS=/غسيل\s+(?:ال)?كل|الفشل\s+الكلوي|زراعة\s+الكلى|السرطان|الأورام|التوحد|السكري|الزهايمر|التصلب|طب\s+العيون|زراعة\s+القوقعة/;
const HEALTH_TRACK=/المسارات:[^.]*(?<![\p{L}])(?:الصحة|الصحية|الصحي)(?![\p{L}])/u;
function enrichQalbiFit(item) {
  if(item.fitOverride) return {...item,fitCategory:item.fitOverride,fitPriority:10,fitReason:item.fitReasonOverride||'الأهلية مشروطة؛ تحقق من انطباق شروط الجهة على جمعية قلبي قبل تخصيص وقت للتقديم.'};
  const title=String(item.title||'');
  const text=`${title} ${item.excerpt||''} ${item.evidence||''}`;
  const officialCategory=item.serviceCategory||['الدعم التشغيلي والمالي','الحوكمة والامتثال','بناء القدرات','المنصات والبرامج الرقمية','مناسبات وجوائز','اخرى'].find(category=>text.includes(category))||null;
  if(/(?:مرضى القلب|أمراض القلب|جراحة القلب|عمليات القلب|مرض القلب|القسطرة القلبية|عيادة قلبية|صحة القلب)/.test(text)) return {...item,serviceCategory:officialCategory,fitCategory:'صحة القلب',fitPriority:1,fitReason:'يتناول صحة القلب أو علاج مرضاه؛ طابق نطاق الخدمة وأهلية الجمعية من المصدر.'};
  // A programme for one other illness («دعم غسيل الكلى») is health, but not heart patients' treatment.
  if(OTHER_ILLNESS.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'علاج تخصص آخر',fitPriority:9,fitReason:'برنامج مخصص لمرض آخر غير القلب حسب عنوانه؛ لا يُقترح ضمن خطوات اليوم.'};
  if(HEALTH_TRACK.test(text)) return {...item,serviceCategory:officialCategory,fitCategory:'العلاج والرعاية الصحية',fitPriority:1,fitReason:'الصحة من المسارات المعلنة لهذه الدورة؛ تحقق من المصدر أن علاج مرضى القلب ضمنها.'};
  if(/(?:العمليات\s+الجراحية|علاج\s+المرضى|تكاليف\s+العلاج|الخدمات\s+الصحية|فواتير\s+علاج|الفواتير\s+(?:العلاجية|الطبية)|الأجهزة\s+الطبية|أجهزة\s+طبية|الجمعيات\s+الصحية|الجهات\s+الصحية|الرعاية\s+الصحية|غير\s+القادرين\s+على\s+(?:العلاج|تحمل))/.test(text)) return {...item,serviceCategory:officialCategory,fitCategory:'العلاج والرعاية الصحية',fitPriority:1,fitReason:'يموّل العلاج أو الخدمات الصحية عبر الجمعيات؛ مجال قريب من عمل قلبي. طابق المنتج والأهلية من المصدر.'};
  if(/(?:(?:استقبال|تقديم)\s+طلبات\s+المنح|المنح\s+(?:لشركائها|للجهات\s+الخيرية)|فترة\s+(?:المنح|التقديم)|برنامج\s+المنح|دورة\s+المنح)/.test(text)&&!/(?:جائزة|مسابقة)/.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'تمويل المشاريع',fitPriority:2,fitReason:'إعلان فترة منح لجهات خيرية؛ تحقق من المسارات المفتوحة ومن شرط التسجيل المسبق شريكًا لدى الجهة.'};
  if(/تقويم منح صندوق دعم الجمعيات/.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'متابعة تقويم المنح',fitPriority:2,fitReason:'إشعار لتحديث فترات منح الصندوق من التقويم الرسمي؛ ليس منحة مستقلة ولا يعني أن باب التقديم مفتوح.'};
  if(/سلامة المرضى/.test(text)) return {...item,serviceCategory:officialCategory,fitCategory:'سلامة المرضى',fitPriority:3,fitReason:'جائزة لمشروع منفذ يحسن سلامة الرعاية؛ قد تلائم مشروعًا لقلبي موثقًا في سلامة الإجراءات أو إشراك مرضى القلب، لكنها ليست منحة تشغيلية. يلزم تطابق مسار رسمي وأثر قابل للقياس.'};
  if(/^\s*منحة(?:\s|$)/.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'تمويل المشاريع',fitPriority:2,fitReason:'فرصة تمويل بصيغة منحة؛ طابق مجال المشروع وشروط الجهة والنافذة قبل بدء الطلب.'};
  if(/(?:جائزة|مسابقة|ترشيح)/.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'جوائز ومسابقات',fitPriority:8,fitReason:'ليست منحة تشغيلية مباشرة. طابق الفئة المستهدفة وشروط المشاركة مع برامج قلبي؛ وقدّمها للفريق كتطابق محتمل فقط عند وجود برنامج مناسب.'};
  if(/(?:جمع التبرعات|تنمية الموارد المالية|حملات التبرع|منصة للتبرع|متجر تبرعات|تكاليف جمع الأموال|تكاليف جمع الاموال)/.test(title)) return {...item,serviceCategory:officialCategory,fitCategory:'تنمية الموارد',fitPriority:3,fitReason:'قد يدعم جمع الموارد للجمعية؛ راجع التكلفة واحتمال تداخله مع متجر قلبي الحالي.'};
  if(officialCategory==='الدعم التشغيلي والمالي') return {...item,serviceCategory:officialCategory,fitCategory:'تشغيل الجمعية',fitPriority:4,fitReason:'مصنف رسميًا ضمن الدعم التشغيلي والمالي؛ تحقق من التكلفة والشروط وما إذا كان يخفض مصروفًا قائمًا.'};
  if(officialCategory==='الحوكمة والامتثال') return {...item,serviceCategory:officialCategory,fitCategory:'جاهزية الجمعية',fitPriority:5,fitReason:'مصنف رسميًا ضمن الحوكمة والامتثال؛ قد يساعد في جاهزية الجمعية ومتطلبات الجهات المانحة.'};
  if(officialCategory==='بناء القدرات') return {...item,serviceCategory:officialCategory,fitCategory:'بناء قدرات الفريق',fitPriority:6,fitReason:'مصنف رسميًا ضمن بناء القدرات؛ راجع الفئة المستفيدة والتكلفة وارتباط الخدمة بخطة الجمعية.'};
  if(officialCategory==='المنصات والبرامج الرقمية') return {...item,serviceCategory:officialCategory,fitCategory:'التحول الرقمي',fitPriority:7,fitReason:'مصنف رسميًا ضمن الخدمات الرقمية؛ راجع مدى ملاءمته لأدوات قلبي الحالية وشروط الخصم.'};
  if(officialCategory==='مناسبات وجوائز') return {...item,serviceCategory:officialCategory,fitCategory:'جوائز وفرص خاصة',fitPriority:8,fitReason:'مصنف رسميًا ضمن المناسبات والجوائز؛ تحقق من موعد المشاركة وطبيعة المكافأة ومتطلبات الترشح.'};
  return {...item,serviceCategory:officialCategory,fitCategory:'خدمات للجمعيات',fitPriority:9,fitReason:officialCategory?`المصدر يصنف الخدمة ضمن «${officialCategory}»؛ يلزم تقييم فائدتها لاحتياج قائم.`:'عرض للجمعيات دون تطابق مباشر مؤكد مع مجال قلبي؛ راجع التفاصيل قبل المتابعة.'};
}
function isSourceStale(prior, now=Date.now()) {
  const success=Date.parse(prior?.lastSuccessAt||(prior?.lastError?'':prior?.lastCheckedAt)||'');
  return !Number.isFinite(success)||now-success>2*INTERVAL_MS+86400000;
}
/** Per-source check state for verification (id -> {lastSuccessAt,lastError,...}). */
async function getSourceStates() {
  const [state,list]=await Promise.all([readState(),sources()]);
  const byName=new Map(list.map(source=>[source.name,source.id]));
  const out={};
  for(const source of list){const prior=state.sources?.[source.id]||{};out[source.id]={id:source.id,name:source.name,url:source.url,tier:source.tier||null,donorId:source.donorId??null,lastResult:prior.lastResult||null,nextDueAt:source.tier?directory.nextDueAt(source.tier,prior.lastAttemptAt,INTERVAL_MS):null,manualOnly:!!source.manualOnly,lastAttemptAt:prior.lastAttemptAt||prior.lastCheckedAt||null,lastSuccessAt:prior.lastSuccessAt||(prior.lastError?null:prior.lastCheckedAt||null),lastError:plainError(prior.lastError)||null,consecutiveFailures:Number(prior.consecutiveFailures)||0};}
  return {bySourceId:out,idForName:name=>byName.get(name)||null,intervalHours:INTERVAL_MS/3600000};
}
/**
 * The source-status page: every automatic source with its last check, and the daily success rate of the priority
 * sources (a priority source counts as a success when its last check within the past 24 hours succeeded; one not
 * checked in that time counts as a failure, so an idle monitor never looks healthy).
 */
async function getSourceHealth(now = Date.now()) {
  const [state, list] = await Promise.all([readState(), sources()]);
  const day = 24 * 3600 * 1000;
  const rows = list.map(source => {
    const prior = state.sources?.[source.id] || {};
    const lastSuccessAt = prior.lastSuccessAt || null, lastAttemptAt = prior.lastAttemptAt || prior.lastCheckedAt || null;
    const okToday = Boolean(lastSuccessAt && now - Date.parse(lastSuccessAt) <= day && (!lastAttemptAt || Date.parse(lastSuccessAt) >= Date.parse(lastAttemptAt)));
    const checkedToday = Boolean(lastAttemptAt && now - Date.parse(lastAttemptAt) <= day);
    return { id: source.id, name: source.name, url: source.url, kind: source.kind, tier: source.tier || null, priority: Boolean(source.priority), manualOnly: Boolean(source.manualOnly), manualReason: source.manualOnly ? source.manualReason || '' : '', lastAttemptAt, lastSuccessAt, lastResult: source.manualOnly ? 'manual-only' : prior.lastResult || 'never-checked', error: plainError(prior.lastError) || null, consecutiveFailures: Number(prior.consecutiveFailures) || 0, okToday, checkedToday, history: (prior.checkHistory || []).slice(0, 7).map(({ at, ok, error }) => ({ at, ok, error: error ? plainError(error) : null })) };
  });
  const priority = rows.filter(row => row.priority);
  const succeeded = priority.filter(row => row.okToday).length;
  return { generatedAt: new Date(now).toISOString(), lastRunAt: state.status?.lastRunAt || null, running, priority: { total: priority.length, succeeded, checked: priority.filter(row => row.checkedToday).length, rate: priority.length ? Math.round(1000 * succeeded / priority.length) / 10 : 0, target: 90 }, all: { total: rows.filter(row => !row.manualOnly).length, succeeded: rows.filter(row => !row.manualOnly && row.okToday).length, manual: rows.filter(row => row.manualOnly).length }, sources: rows };
}
/** Changes detected on source pages, newest first. */
async function getChanges() {
  const state = await readState();
  return Object.values(state.changes || {}).sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)));
}
/** Records a team decision on a detected change: approved (with the opportunity it became) or dismissed. */
async function decideChange(id, { decision, by, note = '', opportunityId = '' }) {
  if (running || restoring) throw Object.assign(new Error('الفحص الآلي جارٍ الآن. أعد المحاولة بعد انتهائه.'), { status: 409 });
  const state = await readState();
  const change = state.changes?.[id];
  if (!change) return null;
  if (change.status !== 'تحتاج تحقق') throw Object.assign(new Error(`سبق البت في هذا التغيير (${change.status}).`), { status: 409 });
  Object.assign(change, { status: decision === 'approve' ? 'معتمد' : 'مستبعد', decidedBy: by, decidedAt: new Date().toISOString(), note: String(note || '').slice(0, 500), opportunityId: opportunityId || null });
  await writeState(state);
  return change;
}
function isRunning() { return running; }
async function getBackupData() { return readState(); }
async function restoreBackupData(snapshot,applyWorkspace=async()=>{}) {
  if(running||restoring)throw Object.assign(new Error('الفحص الآلي جارٍ الآن. أعد محاولة الاستعادة بعد انتهائه.'),{status:409});
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)||!snapshot.opportunities||typeof snapshot.opportunities!=='object'||Array.isArray(snapshot.opportunities)||!snapshot.sources||typeof snapshot.sources!=='object'||Array.isArray(snapshot.sources))throw Object.assign(new Error('بيانات الرصد داخل النسخة غير صالحة.'),{status:400});
  restoring=true;
  const current=await readState();
  try {
    const safe={...snapshot,status:{...(snapshot.status||{}),running:false}};
    await writeState(safe);
    await applyWorkspace();
    return true;
  } catch(error) {
    try { await writeState({...current,status:{...(current.status||{}),running:false}}); }
    catch(rollbackError) { console.error('Failed to roll back opportunity monitor state after restore error',rollbackError); }
    throw error;
  }
  finally { restoring=false; }
}
async function getStatus() {
  const state = await readState();
  const sourceList = await sources();
  const sourceState=state.sources||{};
  const currentOpportunities=await publishedOpportunities(state);
  const fundingOpportunities=currentOpportunities.filter(item=>!String(item.confidence||'').includes('دليل خدمات ممكني القطاع'));
  const serviceOffers=currentOpportunities.filter(item=>String(item.confidence||'').includes('دليل خدمات ممكني القطاع'));
  // Directory funders are reported separately (tiered, checked in batches); the health figures cover the core sources.
  const directorySources=sourceList.filter(source=>source.tier&&!source.manualOnly);
  const automatic=sourceList.filter(source=>!source.manualOnly&&!source.tier);
  const directoryHealth={total:directorySources.length,batch:DIRECTORY_BATCH,tickHours:DIRECTORY_TICK_MS/3600000,byTier:Object.fromEntries(directory.TIERS.map(tier=>[tier,directorySources.filter(source=>source.tier===tier).length])),weeklyCapacity:directory.weeklyCapacity({batch:DIRECTORY_BATCH,cycleMs:INTERVAL_MS,tickMs:DIRECTORY_TICK_MS}),checked:directorySources.filter(source=>sourceState[source.id]?.lastAttemptAt).length,failed:directorySources.filter(source=>sourceState[source.id]?.lastResult&&sourceState[source.id].lastResult!=='success').length,lastRun:state.status?.directoryRun||null};
  directoryHealth.everyWeek=directoryHealth.total<=directoryHealth.weeklyCapacity;
  const health={automaticSourceCount:automatic.length,manualSourceCount:sourceList.length-automatic.length,failedSourceCount:automatic.filter(source=>sourceState[source.id]?.lastError).length,staleSourceCount:automatic.filter(source=>isSourceStale(sourceState[source.id])).length,neverCheckedSourceCount:automatic.filter(source=>!sourceState[source.id]?.lastCheckedAt).length};
  health.complete=health.failedSourceCount===0&&health.neverCheckedSourceCount===0;
  health.note=health.complete?'':'بعض المصادر لم تُفحص بنجاح؛ غياب فرص منها لا يعني عدم وجود فرص.';
  return { ...state.status, ...health, intervalHours:INTERVAL_MS/3600000, opportunityCount:fundingOpportunities.filter(item=>!isExpired(item.deadline)&&item.windowStatus!=='مغلق').length, serviceOfferCount:serviceOffers.filter(item=>!isExpired(item.deadline)&&item.windowStatus!=='مغلق').length,
    directory:directoryHealth,
    sources:sourceList.filter(source=>!source.tier).map(source=>({id:source.id,name:source.name,url:source.url,lastCheckedAt:sourceState[source.id]?.lastCheckedAt||null,pagesChecked:sourceState[source.id]?.pagesChecked||null,catalogSnapshot:sourceState[source.id]?.catalogSnapshot||null,newsWatch:source.kind==='news-watch'?{watching:(source.watch||[]).length,national:(source.watch||[]).filter(w=>w.type!=='grant'||newsWatch.NATIONAL.some(([n])=>n===w.name)).length,searched:sourceState[source.id]?.newsSearched??null,kept:sourceState[source.id]?.newsKept??null,dropped:Object.entries(sourceState[source.id]?.newsDropped||{}).map(([key,count])=>({label:newsWatch.DROP_LABELS[key]||key,count})),nearMisses:sourceState[source.id]?.newsNearMisses||[],x:sourceState[source.id]?.xNote||(process.env.X_BEARER_TOKEN?'منصة إكس مفعّلة':'منصة إكس غير مفعّلة: تحتاج اشتراكًا مدفوعًا يضيفه مسؤول المنصة')}:null,permitStatus:sourceState[source.id]?.permitStatus||null,permitExpiryDate:sourceState[source.id]?.permitExpiryDate||null,permitReportsStatus:sourceState[source.id]?.permitReportsStatus||null,lastAttemptAt:sourceState[source.id]?.lastAttemptAt||sourceState[source.id]?.lastCheckedAt||null,lastSuccessAt:sourceState[source.id]?.lastSuccessAt||null,lastResult:source.manualOnly?'manual-only':sourceState[source.id]?.lastResult||(sourceState[source.id]?.lastError?'error':sourceState[source.id]?.lastCheckedAt?'success':'never-checked'),consecutiveFailures:Number(sourceState[source.id]?.consecutiveFailures)||0,nextRetryAt:sourceState[source.id]?.nextRetryAt||null,checkHistory:(sourceState[source.id]?.checkHistory||[]).slice(0,10),stale:!source.manualOnly&&isSourceStale(sourceState[source.id]),error:source.manualOnly?(source.manualReason||plainError(sourceState[source.id]?.lastError)||'تحقق يدوي مطلوب'):plainError(sourceState[source.id]?.lastError)||null,manualOnly:!!source.manualOnly,manualReason:source.manualOnly?(source.manualReason||sourceState[source.id]?.lastError||'تحقق يدوي مطلوب'):null,kind:source.kind})) };
}
module.exports={nightTick,dayTick,isNight,pruneChanges,CHANGE_LIMIT,DIRECTORY_BATCH,buildSources,enrichQalbiFit,isUsefulOpportunity,isRetiredSourceItem,start,runMonitor,getCycles,getOpportunities,getStatus,getBackupData,restoreBackupData,setNewOpportunityHandler,setSourceFailureHandler,getSourceStates,getSourceHealth,getChanges,decideChange,PRIORITY_FIXED,isRunning,scheduleRetries,
  _test:{pageLooksBlocked,pageAnnouncement,periodEnd,noteChange,relevantSentences,candidateLinks,datesIn,readDeadline,hasHijriOnlyDeadline,yearlessDeadline,windowStatusFromText,hasOldExplicitYear,inspectAnnouncement,asfCalendarWindow,cleanExcerpt,collapseClosedAsfGrants,enrichQalbiFit,extractDeadline,extractExplicitDeadline,recordOpportunity,resolveOpportunityId,publishedOpportunities,recordCheck,linksIn,isOpportunity,fetchPage,readState,writeState,emptyState,digest,STATE_FILE,sources,scan,fetcher}};
