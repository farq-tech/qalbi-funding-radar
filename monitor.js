const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '.monitor-data');
const STATE_FILE = path.join(DATA_DIR, 'opportunity-monitor.json');
const WORKSPACE_FILE = path.join(DATA_DIR, 'qalbi-workspace.json');

async function readDonors() {
  try {
    const records=JSON.parse(await fs.readFile(path.join(__dirname,'donors.json'),'utf8'));
    return Array.isArray(records)?records:[];
  } catch(error) {
    if(error.code==='ENOENT')return [];
    throw error;
  }
}
const INTERVAL_MS = Math.max(6, Number(process.env.MONITOR_INTERVAL_HOURS) || 24) * 60 * 60 * 1000;
const HEADERS = { 'user-agent': 'QalbiOpportunityRadar/1.0 (+https://qalbi-funding-radar-production.up.railway.app)', accept: 'text/html,application/xhtml+xml' };
const SUPPORT = /منح|دعم|تمويل|رعاية|فرص|فرصة|جائزة|مبادرة|إغاث|صحي/;
const ACTION = /فتح\s*باب|(?:سيتم\s+)?فتح\s+(?:باب\s+)?(?:التقديم|الطلبات|الترشيح|استقبال)|استقبال\s+(?:طلبات|الطلبات)|بدء\s+التقديم|بدأ\s+التقديم|التقديم\s+(?:مفتوح|متاح)|آخر\s*موعد|دعوة.{0,35}(?:للتقديم|بطلبات|للجمعيات|للجهات)|سجل.{0,45}(?:جهتك|الجمعية|الجهات).{0,35}(?:فرص|دعم|منح)|فرص\s+(?:المنح|الدعم).{0,35}(?:متاحة|جديدة|لعام|للعام)|تعلن.{0,50}(?:استقبال|فتح|بدء).{0,30}(?:الطلبات|التقديم|المنح)|ابدأ\s+الخدمة|تقدم\s+(?:بطلبك|الآن)|اطلب\s+الخدمة/;
const RULE_VERSION = 17;
const CLOSED = /(?:مغلق|انتهى|انتهت|أغلق|أُغلق|نفد المخصص)/;
const OPEN = /(?:مفتوح|متاح|متاحة|يستقبل الطلبات|استقبال الطلبات|التقديم مستمر)/;
const AR_DIGITS = {'٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'};

function decodeEntities(value) {
  return String(value).replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const cp = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : all;
    }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[entity.toLowerCase()] || all;
  });
}
function plain(value) {
  return decodeEntities(String(value).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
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
function normalizedDigits(text) { return String(text).replace(/[٠-٩]/g, n => AR_DIGITS[n]); }
function extractDeadline(text) {
  const value = normalizedDigits(text);
  const found = [];
  const add = (year,month,day) => {
    year=Number(year);month=Number(month);day=Number(day);
    if(year>=2000&&year<=2099&&month>=1&&month<=12&&day>=1&&day<=31) found.push(`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`);
  };
  for (const m of value.matchAll(/(20\d{2})-(\d{1,2})-(\d{1,2})/g)) add(m[1],m[2],m[3]);
  const months = {'يناير':1,'فبراير':2,'مارس':3,'أبريل':4,'ابريل':4,'مايو':5,'يونيو':6,'يوليو':7,'أغسطس':8,'اغسطس':8,'سبتمبر':9,'أكتوبر':10,'اكتوبر':10,'نوفمبر':11,'ديسمبر':12};
  const monthPattern='يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر';
  const namedPattern=new RegExp(`(\\d{1,2})(?:\\s*(?:إلى|حتى|[-–])\\s*(\\d{1,2}))?\\s*(${monthPattern})\\s*[,،]?\\s*(20\\d{2})`,'g');
  for (const m of value.matchAll(namedPattern)) add(m[4],months[m[3]],m[2]||m[1]);
  for (const m of value.matchAll(/(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})/g)) {
    const a=Number(m[1]),b=Number(m[2]); add(m[3],a>12?b:b>12?a:b,a>12?a:b>12?b:a);
  }
  return found.sort().at(-1)||'';
}
function extractExplicitDeadline(text) {
  const normalized=normalizedDigits(text);
  const cue=normalized.match(/(?:آخر\s*موعد|موعد\s*(?:الإغلاق|الإقفال)|تاريخ\s*(?:الإغلاق|انتهاء\s+العرض)|ينتهي\s+(?:العرض|التقديم)|يغلق\s+(?:باب\s+)?التقديم|صالح\s+حتى|ساري\s+حتى|العرض\s+ينتهي)[^،؛.]{0,100}/);
  return cue?extractDeadline(cue[0])||null:null;
}
function isExpired(deadline) { return deadline && deadline < new Date().toISOString().slice(0,10); }
function isOpportunity(text) { return SUPPORT.test(text) && ACTION.test(text); }
function isOfficialAsfGrant(item) {
  return String(item.sourceName||'').startsWith('صندوق دعم الجمعيات') && /منحة/.test(String(item.title||''));
}
function isUsefulOpportunity(item) {
  const title=plain(item.title||'');
  if(isOfficialAsfGrant(item))return true;
  if(String(item.confidence||'').includes('تقويم صندوق دعم الجمعيات'))return true;
  if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع'))return true;
  if(title.includes('@')||/^(?:كيف|لماذا|متى|أين)(?:\s|$)|^ما\s+(?:هي|هو)(?:\s|$)|^(?:تواصل معنا|اتصل بنا)(?:\s|$)/.test(title))return false;
  return isOpportunity(`${title} ${item.excerpt||''}`);
}
function catalogDuplicateKey(item) {
  if(!String(item.confidence||'').includes('دليل خدمات ممكني القطاع'))return '';
  try {
    const host=new URL(item.opportunityUrl||'').hostname.replace(/^www\./i,'').toLowerCase();
    const title=plain(item.title||'').normalize('NFKC').toLocaleLowerCase('ar').replace(/[\s\p{P}\p{S}]+/gu,' ').trim();
    return host&&title?`${item.sourceName||''}|${host}|${title}`:'';
  }catch{return '';}
}
async function publishedOpportunities(state) {
  const items=Object.values(state.opportunities||{}).filter(isUsefulOpportunity).map(withOfficialCalendar).map(item=>isExpired(item.deadline)?{...item,windowStatus:'مغلق'}:item);
  let workspace={};
  try{workspace=JSON.parse(await fs.readFile(WORKSPACE_FILE,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  const trackedIds=new Set([
    ...Object.keys(workspace.opportunityApplications||{}),
    ...(workspace.tasks||[]).filter(task=>task.status!=='مكتملة'&&task.relatedType==='فرصة مرصودة').map(task=>String(task.relatedId))
  ]);
  const groups=new Map(),result=[];
  for(const item of items){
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
  return result;
}
function asfCalendarWindow(item) {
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
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'numeric'}).formatToParts(new Date());
  const year=Number(parts.find(part=>part.type==='year')?.value),month=Number(parts.find(part=>part.type==='month')?.value);
  const status=year<2026?'مغلق':year>2026?'يحتاج تحقق':month<months[0]?'موسمي':month>months[1]?'مغلق':'مفتوح';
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
  const note=year>2026?'الجدول المنشور المتاح يخص عام 2026 فقط؛ تحقق من تقويم العام الحالي وصفحة المنتج قبل اعتماد حالة التقديم.':currentEmergencyClosed?'صفحة المنتج الرسمية تعرض الخدمة حاليًا «مغلق». انتهت فترة تقويم 2026 المنشورة (مايو–نوفمبر)؛ لا تعتمد فتحها إلا بعد تحديث رسمي جديد.':outsideEmergencyWindow&&emergencyOperating?'تقويم 2026 يحدد فترة مايو–نوفمبر، بينما تذكر الأسئلة الشائعة إتاحة الطارئ التشغيلي طوال العام؛ صفحة المنتج تعرض «مغلق» حاليًا، لذا لا يُعتمد التقديم إلا بعد تأكيد الحالة من البوابة.':outsideEmergencyWindow&&emergencyAid?'تقويم 2026 يحدد فترة مايو–نوفمبر؛ صفحة المنتج تعرض «مغلق» حاليًا. تحقق من البوابة عند ظهور حالة طارئة أو إعلان رسمي جديد.':`تقويم صندوق دعم الجمعيات الرسمي لعام 2026 يحدد فترة هذه المنحة في ${range} 2026، وتستمر خلال الفترة أو حتى نفاد المخصص. لا يحدد التقويم يوم إغلاق بعينه.`;
  return {status:effectiveStatus,note,year:2026,months,range,emergencyAid,emergencyOperating,currentEmergencyClosed};
}
function withOfficialCalendar(item) {
  const calendar=asfCalendarWindow(item);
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
function hasOldExplicitYear(text) {
  const year = new Date().getFullYear();
  return [...String(text).matchAll(/\b(20\d{2})\b/g)].some(match=>Number(match[1])<year);
}
function isClosed(text) { return CLOSED.test(text) && !OPEN.test(text); }
function makeSource(id, name, url, kind='website') { return {id,name,url,kind}; }
async function sources() {
  const donors = await readDonors();
  let workspace={};
  try { workspace=JSON.parse(await fs.readFile(WORKSPACE_FILE,'utf8')); } catch(error) { if(error.code!=='ENOENT') throw error; }
  const allDonors=[...donors,...(workspace.customDonors||[])].map(donor=>({...donor,...(workspace.donorUpdates?.[String(donor.id)]||{})}));
  const fixed = [
    makeSource('asf-calendar','صندوق دعم الجمعيات · تقويم المنح','https://asf.gov.sa/ar/grants-calendar','calendar'),
    makeSource('asf-regular','صندوق دعم الجمعيات · المنح الاعتيادية','https://asf.gov.sa/ar/services/regular-grant-products','grant-list'),
    makeSource('asf-targeted','صندوق دعم الجمعيات · المنح الموجهة','https://asf.gov.sa/ar/services/targeted-grant-products','grant-list'),
    (()=>{const source=makeSource('snih-grants','المعهد الوطني لأبحاث الصحة · فرص التمويل البحثي','https://snih.gov.sa/خدماتنا/المنح/','website');source.manualOnly=true;source.manualReason='صفحة المعهد مخصصة لمنح الأبحاث الصحية والفرق البحثية، وليست منحة عامة للجمعيات؛ قيّمها فقط عند وجود مشروع بحثي وشريك مؤهل. يتعذر فحصها آليًا من Railway بسبب مشكلة TLS، لذلك راجع الصفحة الرسمية يدويًا ووثّق الفرصة والموعد.';return source;})(),
    makeSource('spsc-patient-safety-award','المركز السعودي لسلامة المرضى · الجائزة الوطنية','https://www.spsc.gov.sa/ar/extradetails/awardinitiatives','patient-safety-award'),
    makeSource('qalbi-permit-main','المركز الوطني · تصريح التبرعات الإلكتروني qalbi.sa','https://es.ncnp.gov.sa/clds/17835','donation-license'),
    makeSource('qalbi-permit-store','المركز الوطني · تصريح التبرعات الإلكتروني qalbi-store.sa','https://es.ncnp.gov.sa/v5/nonprofits/view_license/15779','donation-license'),
    makeSource('ncnp-competitions','المركز الوطني · المنافسات','https://ncnp.gov.sa/ar/competitions','website'),
    makeSource('ncnp-products','المركز الوطني · خدمات ممكني القطاع','https://ncnp.gov.sa/ar/products?page=0','website'),
    makeSource('saom-updates','مؤسسة أبناء علي الماجد · المستجدات','https://saom.sa/','website'),
    makeSource('health-endowment','صندوق الوقف الصحي · البرامج والشركاء','https://saudihef.org.sa/','website'),
    makeSource('rajhi-humanitarian','مؤسسة الراجحي الإنسانية · المنح','https://alrajhihum.org.sa/','website')
  ];
  const qalbiStore=makeSource('qalbi-store-projects','متجر قلبي · المنتجات المتاحة للطلب','https://qalbi-store.sa/','store-catalog');
  fixed.push(qalbiStore);
  const sourceKey = value => {
    const url = new URL(value);
    url.hash = '';
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  };
  const known = new Set(fixed.map(x => sourceKey(x.url)));
  for (const donor of allDonors) {
    const url = donor['رابط مصدر الرصد'] || donor['رابط الموقع الرسمي'];
    if (!url) continue;
    let key; try { key = sourceKey(url); } catch { continue; }
    if (known.has(key)) continue;
    known.add(key);
    const source=makeSource(`donor-${donor.id}`, donor['الجهة'], url, 'website');
    source.manualOnly=donor['طريقة الرصد']==='يدوي';
    source.manualReason=donor['ملاحظة الرصد']||'';
    fixed.push(source);
  }
  return fixed;
}
async function readState() {
  try { return JSON.parse(await fs.readFile(STATE_FILE, 'utf8')); }
  catch { return { opportunities: {}, sources: {}, status: { lastRunAt:null, nextRunAt:null, running:false, scanned:0, succeeded:0, failed:0, error:null } }; }
}
async function writeState(state) {
  await fs.mkdir(DATA_DIR, {recursive:true});
  const temp = `${STATE_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(state, null, 2));
  await fs.rename(temp, STATE_FILE);
}
async function fetchPage(url, prior={}) {
  const headers = {...HEADERS};
  if (prior.etag) headers['if-none-match'] = prior.etag;
  if (prior.lastModified) headers['if-modified-since'] = prior.lastModified;
  for(let attempt=0;attempt<2;attempt++) {
    const controller=new AbortController();
    let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('انتهت مهلة الاتصال (12 ثانية)'))},12000)});
    const request=(async()=>{
      const response = await fetch(url, {headers, signal:controller.signal, redirect:'follow'});
      if (response.status === 304) return {notModified:true, etag:prior.etag||'', lastModified:prior.lastModified||''};
      if (!response.ok) {const error=new Error(`HTTP ${response.status}`);error.status=response.status;throw error;}
      const type = response.headers.get('content-type') || '';
      if (!type.includes('text/html') && !type.includes('xml')) {const error=new Error(`نوع محتوى غير مدعوم: ${type}`);error.noRetry=true;throw error;}
      const text = await response.text();
      if (text.length > 3_000_000) {const error=new Error('الصفحة أكبر من الحد المسموح');error.noRetry=true;throw error;}
      return {html:text, finalUrl:response.url, etag:response.headers.get('etag')||'', lastModified:response.headers.get('last-modified')||''};
    })();
    try { return await Promise.race([request,timeout]); }
    catch(error) {
      const retryable=!error.noRetry&&(error.status===408||error.status===429||error.status>=500||!error.status&&(error.message==='fetch failed'||error.message?.startsWith('انتهت مهلة الاتصال')));
      if(attempt===1||!retryable)throw new Error(errorMessage(error));
      await new Promise(resolve=>setTimeout(resolve,500));
    } finally { clearTimeout(timer); }
  }
}
async function scanQalbiStoreCatalog() {
  const endpoint='https://qalbi-store.sa/_app/ucp/mcp';
  const payload={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'search_catalog',arguments:{meta:{'ucp-agent':{profile:'https://qalbi-funding-radar-production.up.railway.app',version:'2026-08-25'}},catalog:{pagination:{limit:100}}}}};
  const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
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
let newOpportunityHandler = null;
function setNewOpportunityHandler(handler) { newOpportunityHandler = typeof handler === 'function' ? handler : null; }
function recordOpportunity(state, source, link, extra={}) {
  const text = String(link.title||'');
  const deadline = extra.noDeadline?null:extractDeadline(link.excerpt||text);
  const signalText = `${text} ${link.excerpt||''}`;
  if ((!extra.currentOpen && !isOpportunity(signalText)) || hasOldExplicitYear(text)) return false;
  const id = digest(`${source.id}|${link.url}|${link.title}`);
  const old = state.opportunities[id];
  const windowStatus=extra.windowStatus||(isClosed(signalText)||isExpired(deadline)?'مغلق':OPEN.test(signalText)?'مفتوح':'يحتاج تحقق');
  state.opportunities[id] = {
    id, title:link.title, sourceName:source.name, sourceUrl:extra.sourceUrl || source.url,
    opportunityUrl:extra.opportunityUrl||link.url, applicationUrl:extra.applicationUrl||null, excerpt:extra.excerpt||link.excerpt||'', deadline:extra.noDeadline?(extra.deadline||null):(extra.deadline||deadline||null),
    windowStatus, applicationMethod:extra.applicationMethod||(extra.applicationUrl?'التقديم عبر رابط إلكتروني مكتشف في الإعلان.':'آلية التقديم غير محددة؛ راجع الإعلان أو المصدر.'),
    status:old?.status||'يحتاج تحقق', confidence:extra.confidence||'مرصود آليًا',
    firstSeen:old?.firstSeen||new Date().toISOString(), lastSeen:new Date().toISOString(),
    evidence:extra.evidence||'ظهر إعلان يتضمن دعمًا أو تمويلًا وخطوة تسجيل أو تقديم في مصدر الجهة.',
    eligibility:extra.eligibility||old?.eligibility||null, requirements:extra.requirements||old?.requirements||null, amount:extra.amount||old?.amount||null,
    benefitType:extra.benefitType||old?.benefitType||null,
    serviceCategory:extra.serviceCategory||old?.serviceCategory||null
  };
  if (!old && !String(state.opportunities[id].confidence||'').includes('دليل خدمات ممكني القطاع') && state.opportunities[id].windowStatus !== 'مغلق') {
    try { newOpportunityHandler?.(state.opportunities[id]); } catch (error) { console.error('New opportunity handler failed', error); }
  }
  return !old;
}
function currentStatus(text) {
  const start = text.search(/(?:منحة|مبادرة|فرصة|برنامج)/);
  const section = start >= 0 ? text.slice(start, start + 900) : text;
  if (isClosed(section)) return 'closed';
  if (OPEN.test(section)) return 'open';
  return 'unknown';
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
        const page = await fetchPage(link.url, previous);
        const text = page.notModified ? '' : plain(page.html);
        const status = page.notModified ? (previous.status || 'unknown') : currentStatus(text);
        srcState.grants[link.url] = {title:link.title,status,lastCheckedAt:new Date().toISOString(),etag:page.etag||previous.etag||'',lastModified:page.lastModified||previous.lastModified||''};
        if (!page.notModified && recordOpportunity(state, source, {...link,excerpt:text.slice(0,1000)}, {sourceUrl:link.url, currentOpen:true, windowStatus:status==='open'?'مفتوح':status==='closed'?'مغلق':'يحتاج تحقق', deadline:extractDeadline(text)||null, excerpt:`حالة الصفحة الرسمية: ${text.slice(0,440)}`, confidence:status==='open'?'حالة التقديم مفتوحة في صفحة الجهة':status==='closed'?'حالة التقديم مغلقة في صفحة الجهة':'حالة التقديم تحتاج تحققًا من صفحة الجهة',evidence:`صفحة المنحة الرسمية: ${status==='open'?'تظهر التقديم مفتوحًا':status==='closed'?'تظهر التقديم مغلقًا':'لم تحسم حالة التقديم'}.`,applicationMethod:'التقديم عبر صفحة المنحة الرسمية؛ تحقق من وجود زر أو نموذج التقديم داخلها.'})) discovered++;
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
  const detailedPosition=titlePositions.find(position=>{const context=body.slice(position,position+1800);return /(?:المخصصة\s+لاستقبال\s+طلبات\s+المشاريع|المرحلة\s+الثانية|آخر\s*موعد|موعد\s+(?:الإغلاق|التقديم))/.test(context)&&!!extractDeadline(context);});
  const titlePos=detailedPosition??titlePositions[0]??-1;
  const statusText=titlePos>=0?body.slice(titlePos,titlePos+1800):'';
  const excerpt=titlePos>=0?body.slice(titlePos,titlePos+680):link.title;
  const deadline=extractDeadline(statusText)||null;
  const detailLinks=linksIn(page.html,page.finalUrl);
  let appLink=detailLinks.find(item=>/(?:منصة المنح|بوابة المنح|ابدأ الخدمة|رابط التقديم|تقديم الطلب|تسجيل الدخول)/.test(item.title)&&item.url!==link.url)
    || detailLinks.find(item=>/(?:منح|تقديم|طلبات)/.test(item.title)&&item.url!==link.url&&new URL(item.url).hostname!==new URL(page.finalUrl).hostname);
  if(!appLink&&/(?:جائزة|مسابقة)/.test(link.title)){
    const contestPortal=detailLinks.find(item=>{try{return /(?:award|contest|competition|yoaward)/i.test(new URL(item.url).hostname)&&new URL(item.url).hostname!==new URL(page.finalUrl).hostname;}catch{return false;}});
    if(contestPortal){
      appLink=contestPortal;
      try{
        const portal=await fetchPage(contestPortal.url);
        const entityTrack=linksIn(portal.html,portal.finalUrl).find(item=>/(?:الكيانات|تقدمs+للمسار)/.test(item.title)&&/(?:\/tracks\/|\/apply(?:\/|$))/i.test(new URL(item.url).pathname));
        if(entityTrack)appLink=entityTrack;
      }catch{}
    }
  }
  const windowStatus=isClosed(statusText)||isExpired(deadline)?'مغلق':OPEN.test(statusText)?'مفتوح':'يحتاج تحقق';
  const email=statusText.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0];
  const mailCue=/(?:التقديم|إرسال|ترسل|تُرسل|يرسل الطلب|عبر البريد|بريد إلكتروني)/.test(statusText);
  const acceptedOrganizationsOnly=/(?:الجهات المقبولة|للجهات المقبولة|الجهات المعتمدة)/.test(statusText)&&/(?:منصة|بوابة)/.test(statusText);
  const applicationMethod=acceptedOrganizationsOnly?'الإعلان يذكر رفع المشاركات عبر المنصة للجهات المقبولة فقط؛ تحقق من قبول جمعية قلبي وإمكانية التقديم الأولي قبل اعتبار الموعد فرصة متاحة لها.':appLink?'التقديم عبر رابط أو بوابة إلكترونية مذكورة في الإعلان.':email&&mailCue?`الإعلان يذكر التقديم بالبريد: ${email}`:mailCue?'الإعلان يشير إلى إرسال الطلب؛ وسيلة الإرسال تحتاج تحققًا.':'آلية التقديم غير محددة في الإعلان؛ راجع المصدر الرسمي.';
  return {excerpt,deadline,applicationUrl:appLink?.url||null,windowStatus,applicationMethod};
}
let running = false;
let restoring = false;
async function runMonitor(sourceIds=null) {
  if (running||restoring) return;
  running = true;
  const selectedOnly=Array.isArray(sourceIds)&&sourceIds.length>0;
  const state = await readState();
  if (state.ruleVersion !== RULE_VERSION) {
    state.opportunities = state.opportunities || {};
    for (const item of Object.values(state.opportunities)) {
      if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع'))item.excerpt=cleanCatalogExcerpt(item.excerpt||'',item.title||'');
      if(String(item.confidence||'').includes('دليل خدمات ممكني القطاع')){
        if(item.applicationUrl&&item.applicationUrl===item.opportunityUrl&&!/^mailto:/i.test(item.applicationUrl))item.applicationUrl=null;
        if(/\/CMS_Portal\/PagePreview/i.test(item.opportunityUrl||'')&&item.sourceUrl)item.opportunityUrl=item.sourceUrl;
        if(!item.applicationUrl)item.applicationMethod='دليل الخدمات يعرض تفاصيل العرض ولا يثبت وجود نموذج تقديم مباشر؛ راجع مقدم الخدمة لتأكيد طريقة الاستفادة والتوافر.';
      }
      item.windowStatus ||= (isClosed(`${item.title||''} ${item.excerpt||''}`)||isExpired(item.deadline)?'مغلق':OPEN.test(`${item.title||''} ${item.excerpt||''}`)?'مفتوح':'يحتاج تحقق');
      item.applicationMethod ||= item.applicationUrl?'التقديم عبر رابط إلكتروني مسجل؛ تحقق من أن الرابط ما زال يعمل.':'آلية التقديم غير محددة؛ راجع الإعلان أو المصدر الرسمي.';
    }
    for (const value of Object.values(state.sources||{})) { value.known=[]; delete value.etag; delete value.lastModified; delete value.directoryPages; delete value.directoryMaxPage; delete value.pagesChecked; value.grants={}; }
    state.ruleVersion=RULE_VERSION;
  }
  state.status = {...state.status, running:true, error:null, scanned:0, succeeded:0, failed:0, discovered:0, scanScope:selectedOnly?'selected':'all'};
  await writeState(state);
  let allSources,totalSources;
  try {
    const availableSources=await sources();
    const automaticSources=availableSources.filter(source=>!source.manualOnly);
    totalSources=automaticSources.length;
    if(selectedOnly&&availableSources.some(source=>sourceIds.includes(source.id)&&source.manualOnly))throw new Error('هذا المصدر مضبوط للمراجعة اليدوية ولا يقبل الفحص الآلي.');
    allSources=selectedOnly?automaticSources.filter(source=>sourceIds.includes(source.id)):automaticSources;
    if(!allSources.length)throw new Error('لم يتم تحديد مصدر مراقبة آلي صالح لإعادة الفحص.');
    state.status={...state.status,scanned:allSources.length,totalSources,succeeded:0,failed:0,discovered:0};
    await writeState(state);
  }
  catch (error) {
    state.status = {...state.status,running:false,lastRunAt:new Date().toISOString(),error:String(error.message||error)};
    await writeState(state); running=false; return;
  }
  let succeeded=0, failed=0, discovered=0, cursor=0;
  let progressWrite=Promise.resolve();
  const saveProgress=()=>{state.status={...state.status,running:true,scanned:allSources.length,totalSources,succeeded,failed,discovered,scanScope:selectedOnly?'selected':'all'};progressWrite=progressWrite.then(()=>writeState(state));return progressWrite;};
  const workers = Array.from({length:3}, async () => {
    while (cursor < allSources.length) {
      const source = allSources[cursor++];
      const prior = state.sources[source.id] || {known:[]};
      if (prior.url && prior.url !== source.url) {
        prior.known=[]; prior.monitorLinks=[]; prior.grantLinks=[];
        prior.etag=''; prior.lastModified=''; prior.contentHash='';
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
          state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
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
          state.sources[source.id]=prior;succeeded++;if(discoveredNow)discovered++;await saveProgress();continue;
        }
        if(source.kind==='donation-license'){
          const page=await fetchPage(source.url,{}),text=normalizedDigits(plain(page.html)).replace(/(\d)\s*-\s*(\d)/g,'$1-$2');
          const expiryCue=text.match(/تاريخ\s*(?:الانتهاء|الإنتهاء)[^0-9]{0,80}((?:20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-20\d{2}))/);
          const expiryDate=expiryCue?extractDeadline(expiryCue[1]):null;
          if(!expiryDate)throw new Error('تعذر قراءة تاريخ انتهاء التصريح من صفحة المركز الوطني.');
          const expired=expiryDate<new Date().toISOString().slice(0,10);
          const explicitStatus=text.match(/حالة\s*الترخيص[^|:]{0,30}[|:]\s*([^|.،؛]{1,32})/);
          const permitStatus=explicitStatus&&/منته/i.test(explicitStatus[1])?'منتهٍ':explicitStatus&&/ساري|فعال/i.test(explicitStatus[1])?'ساري':expired?'منتهٍ بحسب تاريخ الانتهاء':'ساري بحسب تاريخ الانتهاء';
          const reportCue=source.id==='qalbi-permit-main'?text.match(/حالة\s*التقارير\s*(متأخرة|متأخر|محدثة|محدث|مكتملة|مكتمل|غير محدثة|غير مكتملة)/):null;
          const permitReportsStatus=reportCue&&/متأخر|غير محدث|غير مكتمل/i.test(reportCue[1])?'متأخرة':reportCue&&/محدث|مكتمل/i.test(reportCue[1])?'محدثة':source.id==='qalbi-permit-main'?'غير محسومة':'غير متاح';
          prior.lastCheckedAt=new Date().toISOString();prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;prior.permitStatus=permitStatus;prior.permitExpiryDate=expiryDate;prior.permitReportsStatus=permitReportsStatus;prior.contentHash=digest(`${permitStatus}|${expiryDate}|${permitReportsStatus}`);
          state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        if(source.kind==='store-catalog'){
          prior.catalogSnapshot=await scanQalbiStoreCatalog();
          prior.lastCheckedAt=prior.catalogSnapshot.checkedAt;
          prior.lastError=null;prior.kind=source.kind;prior.name=source.name;prior.url=source.url;
          state.sources[source.id]=prior;succeeded++;await saveProgress();continue;
        }
        let page = await fetchPage(source.url, prior);
        let links;
        if(source.id==='ncnp-products'){
          links=await scanNcnpCatalog(source,prior,page);
        }else{
          if (page.notModified && !Array.isArray(prior.monitorLinks)) page = await fetchPage(source.url, {});
          if (!page.notModified) {
          const html = page.html;
          const pageLinks = linksIn(html, page.finalUrl);
          const knownItems = [...(prior.known||[]), ...pageLinks.map(link=>digest(`${link.url}|${link.title}`))];
          prior.known = [...new Set(knownItems)].slice(-500);
          prior.monitorLinks = pageLinks.filter(link=>isOpportunity(`${link.title} ${link.excerpt}`)).map(({title,url,excerpt})=>({title,url,excerpt})).slice(0,150);
          if (source.kind === 'grant-list') prior.grantLinks = pageLinks.filter(link=>/منحة/.test(link.title) && /\/services\/(?:regular|targeted)-grant-products\//.test(new URL(link.url).pathname) && /\/\d+$/.test(new URL(link.url).pathname)).map(({title,url,excerpt})=>({title,url,excerpt})).slice(0,60);
          links = prior.monitorLinks;
          prior.contentHash = digest(plain(html));
          prior.etag = page.etag; prior.lastModified = page.lastModified;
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
          const catalogDeadline=catalogCta?extractExplicitDeadline(evidenceExcerpt):candidate.deadline;
          const catalogStatus=catalogCta&&catalogDeadline&&isExpired(catalogDeadline)?'مغلق':candidate.windowStatus;
          if (recordOpportunity(state, {...source}, {...link,excerpt:evidenceExcerpt}, {currentOpen:true,noDeadline:catalogCta,sourceUrl:link.sourcePageUrl||source.url,opportunityUrl,deadline:catalogDeadline,applicationUrl,applicationMethod,windowStatus:catalogStatus,excerpt:evidenceExcerpt,benefitType:link.benefitType,serviceCategory:link.serviceCategory,confidence:catalogCta?'دليل خدمات ممكني القطاع — تحقق من صلاحية العرض':'مرصود آليًا',evidence:catalogCta?'خدمة مجانية أو بخصم مدرجة في دليل المركز الوطني لخدمات ممكني القطاع غير الربحي؛ تحقق من السعر والتوافر لدى مقدم الخدمة.':undefined})) discovered++;
        });
        if (source.kind === 'grant-list') discovered+=await checkGrantList(state, source, prior.grantLinks || [], prior);
        prior.lastCheckedAt=new Date().toISOString(); prior.lastError=null; prior.kind=source.kind;
        prior.name=source.name; prior.url=source.url;
        state.sources[source.id]=prior; succeeded++; await saveProgress();
      } catch (error) {
        prior.lastCheckedAt=new Date().toISOString(); prior.lastError=errorMessage(error);
        prior.name=source.name; prior.url=source.url; prior.kind=source.kind;
        state.sources[source.id]=prior; failed++; await saveProgress();
      }
    }
  });
  try {
    await Promise.all(workers);
    const now = new Date();
    state.status={running:false,lastRunAt:now.toISOString(),nextRunAt:selectedOnly&&state.status.nextRunAt?state.status.nextRunAt:new Date(now.getTime()+INTERVAL_MS).toISOString(),scanned:allSources.length,totalSources,succeeded,failed,discovered,scanScope:selectedOnly?'selected':'all',error:null};
    await writeState(state);
  } catch (error) {
    state.status={...state.status,running:false,lastRunAt:new Date().toISOString(),nextRunAt:new Date(Date.now()+INTERVAL_MS).toISOString(),error:errorMessage(error)};
    await writeState(state);
  } finally { running=false; }
}
function start() {
  setTimeout(() => { runMonitor().catch(error=>console.error('Opportunity monitor failed',error)); }, 1500).unref();
  setInterval(() => { runMonitor().catch(error=>console.error('Opportunity monitor failed',error)); }, INTERVAL_MS).unref();
}
async function getOpportunities() {
  const state = await readState();
  return (await publishedOpportunities(state)).map(enrichQalbiFit)
    .sort((a,b)=>(['مفتوح','يحتاج تحقق','موسمي','مغلق'].indexOf(a.windowStatus||'يحتاج تحقق')-['مفتوح','يحتاج تحقق','موسمي','مغلق'].indexOf(b.windowStatus||'يحتاج تحقق'))||b.lastSeen.localeCompare(a.lastSeen));
}
function enrichQalbiFit(item) {
  if(item.fitOverride) return {...item,fitCategory:item.fitOverride,fitPriority:10,fitReason:item.fitReasonOverride||'الأهلية مشروطة؛ تحقق من انطباق شروط الجهة على جمعية قلبي قبل تخصيص وقت للتقديم.'};
  const title=String(item.title||'');
  const text=`${title} ${item.excerpt||''} ${item.evidence||''}`;
  const officialCategory=item.serviceCategory||['الدعم التشغيلي والمالي','الحوكمة والامتثال','بناء القدرات','المنصات والبرامج الرقمية','مناسبات وجوائز','اخرى'].find(category=>text.includes(category))||null;
  if(/(?:مرضى القلب|أمراض القلب|جراحة القلب|عمليات القلب|مرض القلب|القسطرة القلبية|عيادة قلبية|صحة القلب)/.test(text)) return {...item,serviceCategory:officialCategory,fitCategory:'صحة القلب',fitPriority:1,fitReason:'يتناول صحة القلب أو علاج مرضاه؛ طابق نطاق الخدمة وأهلية الجمعية من المصدر.'};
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
  return { ...state.status, intervalHours:INTERVAL_MS/3600000, opportunityCount:fundingOpportunities.filter(item=>!isExpired(item.deadline)&&item.windowStatus!=='مغلق').length, serviceOfferCount:serviceOffers.filter(item=>!isExpired(item.deadline)&&item.windowStatus!=='مغلق').length,
    sources:sourceList.map(source=>({id:source.id,name:source.name,url:source.url,lastCheckedAt:sourceState[source.id]?.lastCheckedAt||null,pagesChecked:sourceState[source.id]?.pagesChecked||null,catalogSnapshot:sourceState[source.id]?.catalogSnapshot||null,permitStatus:sourceState[source.id]?.permitStatus||null,permitExpiryDate:sourceState[source.id]?.permitExpiryDate||null,permitReportsStatus:sourceState[source.id]?.permitReportsStatus||null,error:source.manualOnly?(source.manualReason||sourceState[source.id]?.lastError||'تحقق يدوي مطلوب'):sourceState[source.id]?.lastError||null,manualOnly:!!source.manualOnly,manualReason:source.manualOnly?(source.manualReason||sourceState[source.id]?.lastError||'تحقق يدوي مطلوب'):null,kind:source.kind})) };
}
module.exports={start,runMonitor,getOpportunities,getStatus,getBackupData,restoreBackupData,setNewOpportunityHandler};
