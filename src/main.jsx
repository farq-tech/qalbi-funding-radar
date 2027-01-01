import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import './styles.css';
import './today.css';
import './brand.css';
import './qalbi-kit.css';
import './focus.css';
import './dark.css';
import './focus-dark.css';
import { QALBI_GLYPHS } from './qalbi-icons.js';
import {compareOpportunities,suitability} from './opportunity-state.js';

const routes = [
  ['home','/index.html','اليوم','home'],
  ['calendar','/calendar.html','التقويم','calendar'],
  ['orgs','/organizations.html','الجهات','building'],
  ['opportunities','/opportunities.html','الفرص المرصودة','radar'],
  ['archive','/archive.html','أرشيف الإعلانات','calendar'],
  ['partners','/partners.html','الشركات والمتبرعون','people'],
  ['applications','/applications.html','مسار الطلبات','send'],
  ['needs','/needs.html','الحالات والمشاريع','plus'],
  ['requirements','/requirements.html','الوثائق','document'],
  ['tasks','/tasks.html','المهام','check'],
  ['reports','/reports.html','التقارير','chart'],
  ['operations','/operations.html','متابعة العمليات','check'],
  ['usage','/usage.html','سجل الاستخدام','people'],
  ['gifts','/gifts.html','التبرعات المقيدة','heart'],
  ['board','/board.html','تقرير المجلس الشهري','document'],
  ['director','/director.html','لوحة المدير التنفيذي','chart'],
  ['checks','/checks.html','تحقق الجهات','check'],
  ['review','/review.html','تحتاج تحقق','check'],
  ['sources','/sources.html','حالة المصادر','radar'],
];
// Four places to go; every older page lives under one of them as a tab.
// `pages` are the tabs used every week; `more` are reached from «المزيد» so the tabs stay few.
const SECTIONS = [
  {id:'today',label:'اليوم',icon:'home',pages:['home'],more:[],extra:['calendar']},
  {id:'funders',label:'الجهات',icon:'building',pages:['orgs'],more:['opportunities','archive','partners','review','sources'],extra:['organization']},
  {id:'apply',label:'التقديمات',icon:'send',pages:['applications','tasks'],more:['needs','requirements'],extra:['application-file']},
  {id:'reports',label:'التقارير',icon:'chart',pages:['reports','director'],more:['usage','gifts','board','operations','checks']},
];
// The monitoring employee does the daily work; oversight pages stay with the manager (hidden, not locked).
const MANAGER_PAGES = new Set(['director','board','operations','checks','sources']);
// Pages reached from a link, not from the tabs.
const EXTRA_PAGES = {organization:'تفاصيل الجهة','application-file':'ملف التقديم'};
const sectionOf = page => SECTIONS.find(section=>section.pages.includes(page)||section.more.includes(page)||section.extra?.includes(page))||SECTIONS[0];
// A page reached from a link (a funder, an application file) shows as a tab only while it is open: alone it has nothing to show.
const openNow = (section,page) => section.more.includes(page)||section.extra?.includes(page)?[page]:[];
const routeOf = id => routes.find(([key])=>key===id);
// Inside a section, a tab whose page shares the section's name gets its own name.
const TAB_LABEL = {home:'خطوات اليوم',orgs:'دليل الجهات',reports:'الملخص والتصدير'};
const tabLabel = (id,label) => TAB_LABEL[id]||label;
const names = Object.fromEntries(routes.map(([id,,label])=>[id,label]));
// Before submission the form asks only status, case and owner; the date and the funder's reference come after.
const PRE_SUBMIT = new Set(['','غير موثق في ملف المتابعة','لم يقدم','قيد التجهيز']);
const applicationStatuses = ['غير موثق في ملف المتابعة','لم يقدم','قيد التجهيز','تم التقديم','قيد المراجعة','مرفوض','مقبول'];
const opportunityStatuses = ['يحتاج تحقق','تم التحقق','قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض'];
const applicationWindowStatuses = ['مفتوح','مغلق','موسمي','يحتاج تحقق'];
const donorRouteOptions=['يحتاج تصنيف من المصدر الرسمي','منحة أو دعم مالي غير مسترد','دعم بناء قدرات أو تدريب','دعم عيني أو تقني','دعم علاجي عبر منشأة','شراكة أو رعاية','برنامج احتضان أو تمكين','تمويل مسترد'];
function normalizedWindowStatus(value) { return value==='نعم'?'مفتوح':value==='لا'?'مغلق':applicationWindowStatuses.includes(value)?value:'يحتاج تحقق'; }
function isApplicationLink(value) { const link=String(value||'').trim();return /^https?:\/\//i.test(link)||/^mailto:[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}$/i.test(link); }
function isEmailApplicationLink(value) { return /^mailto:/i.test(String(value||'')); }
function windowStatusLabel(value) { return normalizedWindowStatus(value)==='مفتوح'?'مفتوح':normalizedWindowStatus(value)==='مغلق'?'مغلق':normalizedWindowStatus(value)==='موسمي'?'موسمي':'يحتاج تحقق'; }
/** What the reader sees for a stage: internal values kept, wording without «يحتاج تحقق». */
function stageText(value) { return value==='يحتاج تحقق'?'بانتظار التحقق':value==='غير موثق في ملف المتابعة'?'لم يبدأ':value; }
/** What the reader sees for a window state: «يحتاج تحقق» is an internal key meaning no announced date or status. */
function windowStatusText(value) { const label=windowStatusLabel(value);return label==='يحتاج تحقق'?'بلا موعد معلن':label; }
function windowStatusTone(value) { const state=normalizedWindowStatus(value);return state==='مفتوح'?'green':state==='مغلق'?'muted':state==='موسمي'?'amber':'red'; }
// An opportunity's window as the official source states it: a past deadline is closed, a stated status is kept, and an
// announced future deadline with no stated status is open. Nothing is downgraded for want of a team check; the card
// shows the source and the date it was read.
function effectiveWindowStatus(item) { const deadline=/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')?item.deadline:'';if(deadline&&deadline<today())return 'مغلق';if(deadline&&/^20\d{2}-\d{2}-\d{2}$/.test(item.openingDate||'')&&item.openingDate>today()&&normalizedWindowStatus(item.windowStatus)==='يحتاج تحقق')return 'موسمي';const status=normalizedWindowStatus(item.windowStatus||item['نافذة مفتوحة الآن؟']);return status==='يحتاج تحقق'&&deadline?'مفتوح':status; }
function hasFreshDonorVerification(d) { return Boolean(String(d['آخر تحقق بواسطة الجمعية']||'').trim()&&isRecentTeamCheck(d['آخر تحقق'])); }
function hasOpenMonitorSourceTask(tasks,sourceId) { const target=String(sourceId||''),donorId=target.match(/^donor-([1-9]\d{0,4})$/)?.[1];return tasks.some(task=>task.status!=='مكتملة'&&(task.relatedType==='مصدر رصد'&&String(task.relatedId)===target||donorId&&task.relatedType==='جهة دعم'&&String(task.relatedId)===donorId)); }
function donorWindowStatus(d) { if(/^20\d{2}-\d{2}-\d{2}$/.test(d['الموعد النهائي']||'')&&d['الموعد النهائي']<today())return 'مغلق';const status=normalizedWindowStatus(d['نافذة مفتوحة الآن؟']);return status==='مفتوح'&&!hasFreshDonorVerification(d)?'يحتاج تحقق':status; }
function isRecentTeamCheck(value,maxDays=7) { if(!value)return false;const timestamp=/^20\d{2}-\d{2}-\d{2}$/.test(String(value))?Date.parse(`${value}T12:00:00+03:00`):Date.parse(value);return Number.isFinite(timestamp)&&timestamp<=Date.now()&&Date.now()-timestamp<=maxDays*86400000; }
// Server-side verification reasons that the card does not already show elsewhere
// (failed source check, opportunity no longer listed, stale source data).
function verificationAlert(item) {
  const v=item?.verification;
  if(!v||v.state!=='needs-verification'||!v.stale)return null;
  const reasons=(v.reasons||[]).filter(reason=>!/^رُصدت آليًا|^لا يوجد موعد نهائي|^لم يسجل الفريق|^انتهت صلاحية آخر تحقق|^آخر محاولة لفحص المصدر فشلت/.test(reason));
  return reasons.length?{label:v.label||'تحتاج تحققًا',reason:reasons[0],all:reasons.join('\n')}:null;
}
function isCatalogOffer(item) { return String(item?.confidence||'').includes('دليل خدمات ممكني القطاع'); }
function routeKindFromText(value) {
  const text=String(value||'');
  if(/تمويل مسترد|قرض|سداد/.test(text))return 'finance';
  if(/برنامج احتضان|احتضان|حاضنة|مسرعة/.test(text))return 'incubator';
  if(/بناء قدرات|تدريب|توظيف|دعم غير مالي/.test(text))return 'capacity';
  if(/دعم عيني|عيني\/تقني|تقني|خدمات مجانية|خدمات مخفضة/.test(text))return 'in-kind';
  if(/منحة|منح|تمويل مشاريع/.test(text))return 'grant';
  if(/تمويل حالات|دعم حالات|دعم علاجي|علاج الحالات|علاج الأفراد|عبر منشأة/.test(text))return 'case-support';
  if(/شراكة|رعاية|استقبال مقترحات/.test(text))return 'partnership';
  return 'unclassified';
}
function donorRouteKind(d) { const explicit=routeKindFromText(d['طبيعة المسار']);return explicit!=='unclassified'?explicit:routeKindFromText(d['نوع الدعم']); }
function donorRouteLabel(d) { const kind=donorRouteKind(d);return kind==='finance'?'تمويل مسترد':kind==='incubator'?'احتضان وتمكين':kind==='partnership'?'شراكة أو رعاية':kind==='capacity'?'بناء قدرات أو تدريب':kind==='in-kind'?'دعم عيني أو تقني':kind==='case-support'?'دعم علاجي عبر منشأة':kind==='unclassified'?'يحتاج تصنيف':windowStatusLabel(donorWindowStatus(d)); }
function donorRouteNote(d) { const kind=donorRouteKind(d);return kind==='finance'?'هذا تمويل مسترد وليس منحة؛ تحقّق من أهلية الجمعية وقدرتها على السداد.':kind==='incubator'?'مسار احتضان وتمكين للجمعيات، وليس منحة نقدية مفتوحة. تحقق من دورة التسجيل وأهلية قلبي ونطاق الدعم المالي.':kind==='partnership'?'مسار شراكة أو رعاية؛ لا يعني وجود دعوة منحة مفتوحة أو ضمان التمويل.':kind==='capacity'?'دعم تدريب أو بناء قدرات؛ تحقق من أهلية الجمعية والبرنامج، ولا تحتسبه منحة نقدية.':kind==='in-kind'?'خدمات أو دعم عيني وتقني؛ تحقق من التوافر والتكلفة وشروط الاستفادة لدى الجهة.':kind==='case-support'?'المسار يتعلق بعلاج حالات عبر منشآت؛ لا تسجله كمنحة للجمعية قبل تأكيد أهلية الجمعية وآلية الإحالة.':kind==='unclassified'?'نوع الدعم غير محسوم من السجل. راجع المصدر الرسمي وصنّف المسار قبل اعتباره منحة أو احتساب نافذته.':''; }
function deadlineMessage(value) {
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(value||''))return 'موعد الإغلاق غير محدد';
  const days=Math.round((new Date(`${value}T00:00:00+03:00`)-new Date(`${today()}T00:00:00+03:00`))/86400000);
  if(days<0)return `انتهى الموعد · ${formatDate(value)}`;
  if(days===0)return 'آخر يوم للتقديم اليوم';
  if(days===1)return 'يغلق غدًا';
  if(days<=30)return `يغلق بعد ${countLabel(days,'يوم',true)}`;
  return `آخر موعد ${formatDate(value)}`;
}
function DeadlineBadge({value}) {
  const hasDate=/^20\d{2}-\d{2}-\d{2}$/.test(value||''),days=hasDate?Math.round((new Date(`${value}T00:00:00+03:00`)-new Date(`${today()}T00:00:00+03:00`))/86400000):null,tone=!hasDate||days<0||days<=7?'red':days<=30?'amber':'teal';
  const countdown=!hasDate?'موعد الإغلاق غير معلن':days<0?'انتهى الموعد':days===0?'آخر يوم للتقديم':days===1?'يغلق غدًا':`متبقي ${new Intl.NumberFormat('en-US', {numberingSystem:'latn'}).format(days)} يومًا`;
  return <span className={`deadline-badge ${tone}`} role="status">{hasDate&&<strong>آخر موعد · {formatDate(value)}</strong>}<small>{countdown}</small></span>;
}
function downloadApplicationChecklist({title,windowStatus,deadline,method,applicationUrl,formUrl,sourceUrl,requirements,eligibility,amount,relatedNeed,relatedProject,requirementMatches}) {
  const requirementList=requirementMatches.length?requirementMatches.map(item=>{const records=(item.docRecords||[item.doc]).filter(doc=>doc?.url);const links=records.map(doc=>`<a href="${esc(doc.url)}">${esc([doc.displayName||item.category,doc.periodLabel].filter(Boolean).join(' · '))}</a>`).join('');return `<li><div><strong>${esc(item.text)}</strong><small>${esc(item.category||'شرط يحتاج مراجعة يدوية')} · ${esc(item.status)}</small></div>${links}</li>`;}).join(''):'<li>لم تسجل متطلبات مفصلة لهذه الجهة؛ راجع الإعلان الرسمي.</li>';
  const sourceLink=sourceUrl&&/^https?:\/\//i.test(sourceUrl)?`<a href="${esc(sourceUrl)}">فتح المصدر الرسمي</a>`:'غير مسجل',applicationLink=isApplicationLink(applicationUrl)?`<a href="${esc(applicationUrl)}">${isEmailApplicationLink(applicationUrl)?'إعداد بريد التقديم الرسمي':'فتح رابط التقديم'}</a>`:'رابط التقديم غير مسجل',formLink=formUrl&&/^https?:\/\//i.test(formUrl)?`<a href="${esc(formUrl)}">تنزيل نموذج الجهة الرسمي</a>`:'';
  const projectRows=relatedProject?[["ملخص المشروع",relatedProject.projectSummary],["المستفيدون",relatedProject.targetBeneficiaries],["الأثر المتوقع",relatedProject.expectedImpact],["مدة التنفيذ",relatedProject.duration],["تفصيل الميزانية الحالي",relatedProject.budgetBreakdown],["مصدر التكلفة الحالي",relatedProject.costSource],["تاريخ التحقق من التكلفة",relatedProject.costSourceCheckedAt],["مصدر المبلغ المتوفر",relatedProject.availableAmountSource],["تاريخ التحقق من المبلغ المتوفر",relatedProject.availableAmountCheckedAt],["مرجع ميزانية تاريخي للمقارنة فقط",relatedProject.historicalBudgetYear&&relatedProject.historicalBudgetReference?`${relatedProject.historicalBudgetYear}: ${relatedProject.historicalBudgetReference} (لا يمثل ميزانية أو فجوة حالية)`:''],["مصدر المرجع التاريخي",relatedProject.historicalBudgetSource],["مزود الخدمة والطاقة",[relatedProject.serviceProvider,relatedProject.serviceCapacity].filter(Boolean).join(' · ')],["مسؤول التنفيذ",relatedProject.projectOwner],["المبلغ المطلوب بمصدر وتاريخ",hasRequiredAmountEvidence(relatedProject)?`${Number(relatedProject.requiredAmount).toLocaleString('en-US', {numberingSystem:'latn'})} ${relatedProject.unit||'ريال'}`:hasAmount(relatedProject.requiredAmount)?'قيمة مدخلة لكنها تحتاج مصدرًا وتاريخ تحقق':''],["المبلغ المتوفر بمصدر وتاريخ",hasAvailableAmountEvidence(relatedProject)?`${Number(relatedProject.availableAmount).toLocaleString('en-US', {numberingSystem:'latn'})} ${relatedProject.unit||'ريال'}`:hasAmount(relatedProject.availableAmount)?'قيمة مدخلة لكنها تحتاج مصدرًا وتاريخ تحقق':'']].filter(([,value])=>String(value||'').trim()):[];
  const projectSection=relatedProject?`<h2>ملف مشروع قلبي المرتبط</h2>${projectRows.length?`<ul>${projectRows.map(([label,value])=>`<li><strong>${esc(label)}:</strong> ${esc(value)}</li>`).join('')}</ul>`:'<p>لم تُسجل تفاصيل تنفيذ أو ميزانية لهذا المشروع بعد.</p>'}<p class="subtle">البيانات كما سجلها الفريق في المرصد؛ راجع مصدر التكلفة واعتماد الميزانية قبل استخدامها في الطلب.</p>`:'';
  const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>حزمة تجهيز الطلب · ${esc(title)}</title><style>body{font-family:Tahoma,Arial,sans-serif;max-width:850px;margin:36px auto;padding:0 20px;color:#183b39;line-height:1.8}header{border-bottom:2px solid #087a73;padding-bottom:14px}h1{font-size:25px;margin:0}h2{font-size:17px;margin:24px 0 8px}.subtle,small{color:#607572}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.box{border:1px solid #dce8e5;border-radius:10px;padding:12px}.grid strong,.grid small{display:block}ul{padding-inline-start:22px}li{padding:8px 0;border-bottom:1px solid #e7eeec}li div{display:grid}a{color:#087a73}button{padding:9px 14px;background:#087a73;color:white;border:0;border-radius:8px;cursor:pointer}@media print{body{margin:0 auto}button{display:none}}</style></head><body><header><p class="subtle">جمعية قلبي · مرصد فرص الدعم · حزمة تجهيز داخلية</p><h1>${esc(title||'فرصة دعم')}</h1><p>تاريخ تجهيز القائمة: ${esc(formatDate(today()))}</p></header><h2>ملخص الفرصة</h2><section class="grid"><div class="box"><strong>حالة التقديم</strong><small>${esc(windowStatusLabel(windowStatus))} · ${esc(deadlineMessage(deadline))}</small></div><div class="box"><strong>قيمة الدعم</strong><small>${esc(amount||'غير محددة')}</small></div><div class="box"><strong>آلية التقديم</strong><small>${esc(method||'تحتاج تحققًا')}</small></div><div class="box"><strong>الاحتياج المرتبط</strong><small>${esc(relatedNeed||'غير مربوط')}</small></div></section><p>${formLink}${formLink?' · ':''}${sourceLink} · ${applicationLink}</p>${projectSection}<h2>المتطلبات ومطابقة وثائق قلبي</h2><p class="subtle">المطابقة أولية آلية. راجع شروط الأهلية وتواريخ صلاحية كل وثيقة مع المصدر الرسمي قبل الإرسال.</p><ul>${requirementList}</ul><h2>الشروط المسجلة</h2><p>${esc([eligibility,requirements].filter(Boolean).join(' · ')||'لم تسجل شروط تفصيلية.')}</p><p class="subtle">هذه الحزمة تساعد على التجهيز فقط. يجب مراجعة الطلب وإرساله من ممثل الجمعية عبر القناة الرسمية.</p><button onclick="window.print()">طباعة / حفظ PDF</button></body></html>`;
  const blob=new Blob([html],{type:'text/html;charset=utf-8'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=`qalbi-application-checklist-${today()}.html`;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function ApplicationGuide({title='فرصة دعم',windowStatus,deadline,method,applicationUrl,formUrl,applicationLinkType,registrationUrl,sourceUrl,requirements,eligibility,amount,relatedNeed='',relatedProject=null,documents=[],trackingHref='/applications.html',windowNote='',expanded=false,showWindowStatus=true,showSourceLink=true,showApplicationLink=true}) {
  const state=normalizedWindowStatus(windowStatus),portalApplicationLink=applicationLinkType==='portal'||/بوابة|منصة/.test(method||''),resourceLines=[eligibility,requirements].filter(Boolean),documentsByType=latestDocumentByCategory(documents),readyDocumentCount=qalbiDocumentTypes.filter(type=>isCurrentReadyDocument(documentsByType[type])).length,requirementMatches=matchGrantRequirements(resourceLines,documents);
  return <details className="application-guide" open={expanded}>
    <summary>كيف أقدّم؟ <span>٤ خطوات واضحة</span></summary>
    <ol>
      <li><span className="guide-number">١</span><div><strong>تحقق من نافذة التقديم</strong><small>{showWindowStatus&&<><Tag tone={windowStatusTone(state)}>{windowStatusText(state)}</Tag> · </>}{deadlineMessage(deadline)}{windowNote&&` · ${windowNote}`}</small>{showSourceLink&&sourceUrl&&<a href={sourceUrl} target="_blank" rel="noopener noreferrer">راجع المصدر الرسمي <Icon name="external" size={12}/></a>}</div></li>
      <li><span className="guide-number">٢</span><div><strong>جهّز متطلبات قلبي</strong><small>{resourceLines.length?resourceLines.join(' · '):'المتطلبات غير مسجلة؛ راجع إعلان الجهة.'}{amount?` · قيمة الدعم: ${amount}`:' · قيمة الدعم غير محددة'}</small>{requirementMatches.length>0&&<ul className="guide-requirements" aria-label="مطابقة أولية للمتطلبات مع وثائق الجمعية">{requirementMatches.map((item,index)=><li key={`${item.text}-${index}`}><span>{item.text}</span><Tag tone={item.tone}>{item.status}</Tag>{item.category&&<small>{item.category}</small>}{item.docRecords?.some(doc=>doc.url)&&<small className="guide-evidence-links">{item.docRecords.filter(doc=>doc.url).map(doc=><a key={doc.id} href={doc.url} target="_blank" rel="noopener noreferrer">{doc.displayName}{doc.periodLabel?` · ${doc.periodLabel}`:''} <Icon name="external" size={12}/></a>)}</small>}</li>)}</ul>}<small>المطابقة اقتراح نصي أولي؛ راجع الشروط والمصدر الرسمي قبل التقديم.</small><div className="guide-prep-actions"><a href="/requirements.html#qalbi-readiness">ملف الجاهزية · {countLabel(readyDocumentCount,'وثيقة جاهزة')} <Icon name="arrow" size={12}/></a><Button type="button" variant="secondary" onClick={()=>downloadApplicationChecklist({title,windowStatus:state,deadline,method,applicationUrl,formUrl,sourceUrl,requirements,eligibility,amount,relatedNeed,relatedProject,requirementMatches})}>تنزيل حزمة التجهيز</Button></div></div></li>
      <li><span className="guide-number">٣</span><div><strong>قدّم بالطريقة المحددة</strong><small>{method||'آلية التقديم غير محددة؛ تحقق من المصدر.'}</small>{formUrl&&/^https?:\/\//i.test(formUrl)&&<a className="text-link" href={formUrl} target="_blank" rel="noopener noreferrer">تنزيل نموذج الجهة الرسمي <Icon name="external" size={13}/></a>}{registrationUrl&&<a className="text-link" href={registrationUrl} target="_blank" rel="noopener noreferrer">تسجيل جهة جديدة <Icon name="external" size={13}/></a>}{applicationUrl?(showApplicationLink&&isApplicationLink(applicationUrl)?<a className={portalApplicationLink?'text-link':state==='مفتوح'?'guide-action':'text-link'} href={applicationUrl} target="_blank" rel="noopener noreferrer">{isEmailApplicationLink(applicationUrl)?state==='مغلق'?'جهّز بريدًا رسميًا للدورة القادمة':'إعداد بريد التقديم الرسمي':portalApplicationLink?'فتح بوابة التقديم الرسمية':state==='مفتوح'?'افتح رابط التقديم وتحقق من النموذج':state==='مغلق'?'راجع صفحة الجهة بعد إغلاق النافذة':state==='موسمي'?'افتح صفحة البرنامج للدورة القادمة':'تحقق من الرابط الرسمي قبل التقديم'} <Icon name="external" size={13}/></a>:null):<small className="guide-unavailable">{state==='مغلق'?'النافذة مغلقة حاليًا.':state==='موسمي'?'تحقق من موعد الدورة القادمة.':'أكد الحالة والرابط قبل بدء التقديم.'}</small>}</div></li>
      <li><span className="guide-number">٤</span><div><strong>سجّل الطلب وتابع النتيجة</strong><small>حدّث مرحلة الطلب، واسم المسؤول، ورقم الطلب من منصة الجهة بعد الإرسال؛ فهو دليل التقديم.</small><a href={trackingHref}>تسجيل حالة الطلب <Icon name="arrow" size={12}/></a></div></li>
    </ol>
  </details>;
}
function PackageHelper({kind,id}) {
  const [pkg,setPkg]=useState(null),[error,setError]=useState(''),[copied,setCopied]=useState('');
  const load=e=>{if(!e.currentTarget.open||pkg)return;api(`/api/submission-package/${kind}/${id}`).then(setPkg).catch(err=>setError(err.message));};
  const copy=async(key,value)=>{try{await navigator.clipboard.writeText(value);setCopied(key);setTimeout(()=>setCopied(''),1500);}catch{setError('تعذر النسخ؛ حدّد النص وانسخه يدويًا.');}};
  const tone=status=>status==='جاهز'||status==='معتمد'?'green':status==='ينقص'||status==='مسودة'?'amber':'muted';
  const fields=pkg?[...pkg.fields.map(item=>[item.key,item.label,item.value]),...pkg.answers.map(item=>[`answer-${item.key}`,item.label,item.text,item.status])]:[];
  return <details className="application-guide" onToggle={load}>
    <summary>حزمة الطلب الجاهزة <span>للنسخ إلى بوابة الجهة</span></summary>
    {error&&<Notice>{error}</Notice>}
    {!pkg&&!error&&<p><small>جارٍ التجهيز…</small></p>}
    {pkg&&<ol>
      {pkg.funder&&<li><span className="guide-number">١</span><div><strong>الحساب لدى {pkg.funder.name}</strong><small><Tag tone={pkg.funder.registrationStatus==='شريك معتمد'?'green':'amber'}>{pkg.funder.registrationStatus}</Tag>{pkg.funder.registrationStatus!=='شريك معتمد'&&' · أغلب الجهات تشترط التسجيل شريكًا قبل فتح الفترة.'}</small>{(pkg.funder.registrationUrl||pkg.funder.applicationUrl)&&<a href={pkg.funder.registrationUrl||pkg.funder.applicationUrl} target="_blank" rel="noopener noreferrer">بوابة الجهة <Icon name="external" size={12}/></a>}<a href={`/organization.html?id=${pkg.funder.id}`}>صفحة الجهة وحالة التسجيل <Icon name="arrow" size={12}/></a></div></li>}
      {pkg.eligibility?.length>0&&<li><span className="guide-number">٢</span><div><strong>أهلية قلبي</strong><ul className="guide-requirements">{pkg.eligibility.map(item=><li key={item.code}><span>{item.label}</span><Tag tone={tone(item.status)}>{item.status}</Tag><small>{item.detail}</small></li>)}</ul></div></li>}
      {pkg.funderBudget&&<li><span className="guide-number">٣</span><div><strong>الميزانية بصيغة الجهة</strong>{pkg.funderBudget.lines.length?<ul className="clean-list">{pkg.funderBudget.lines.map(line=><li key={line}><small>{line}</small></li>)}</ul>:<small>{pkg.funderBudget.note}</small>}{pkg.funderBudget.lines.length>0&&pkg.funderBudget.note&&<small>{pkg.funderBudget.note}</small>}</div></li>}
      <li><span className="guide-number">٤</span><div><strong>نصوص جاهزة للنسخ</strong>{fields.length?<ul className="guide-requirements">{fields.map(([key,label,value,status])=><li key={key}><span>{label}</span>{status&&<Tag tone={tone(status)}>{status}</Tag>}<small style={{whiteSpace:'pre-line'}}>{value}</small><Button type="button" onClick={()=>copy(key,value)}>{copied===key?'نُسخ':'نسخ'}</Button></li>)}</ul>:<small>لا توجد نصوص بعد. اربط الفرصة بمشروع، واكتب الإجابات في بنك الإجابات.</small>}<a href="/requirements.html#answer-bank">بنك الإجابات <Icon name="arrow" size={12}/></a></div></li>
      {pkg.impact?.length>0&&<li><span className="guide-number">٥</span><div><strong>مؤشرات الأثر الموثقة</strong><ul className="clean-list">{pkg.impact.map(item=><li key={item.id}><small>{item.label}: {Number(item.value).toLocaleString('en-US')} {item.unit} {item.period&&`(${item.period})`} — {item.source} · {item.checkedAt}</small></li>)}</ul></div></li>}
      {(pkg.missingFields.length>0||pkg.missingAttachments.length>0)&&<li><span className="guide-number">!</span><div><strong>ما ينقص قبل الإرسال</strong><small>{[...pkg.missingFields,...pkg.missingAttachments.map(item=>item.requirement)].join(' · ')}</small></div></li>}
    </ol>}
  </details>;
}
function ServiceUseGuide({item}) {
  const source=item.opportunityUrl||item.sourceUrl;
  return <details className="application-guide service-use-guide"><summary>كيف نستفيد من هذا العرض؟ <span>٣ خطوات واضحة</span></summary><ol>
    <li><span className="guide-number">١</span><div><strong>حدد الحاجة التي يخدمها</strong><small>{item.fitReason||'اربط المنفعة باحتياج فعلي للجمعية قبل طلبها.'}{item.serviceCategory?` · تصنيف الدليل: ${item.serviceCategory}`:''}</small><a href="/needs.html">راجع مشاريع واحتياجات قلبي <Icon name="arrow" size={12}/></a></div></li>
    <li><span className="guide-number">٢</span><div><strong>أكد التوفر والشروط والتكلفة</strong><small>{item.applicationMethod||'طريقة الاستفادة تحتاج تأكيدًا من مقدم الخدمة.'}{item.amount?` · التكلفة أو قيمة العرض: ${item.amount}`:''}</small><small>الدليل لا يؤكد أن العرض ما زال متاحًا أو مجانيًا؛ خذ التأكيد من مقدم الخدمة.</small>{source&&<a href={source} target="_blank" rel="noopener noreferrer">افتح تفاصيل العرض الرسمية <Icon name="external" size={12}/></a>}</div></li>
    <li><span className="guide-number">٣</span><div><strong>سجّل نتيجة المتابعة</strong><small>حدّث حالة الاستفادة داخل المرصد، وسجل مسؤولًا أو مهمة إذا قرر الفريق المتابعة.</small></div></li>
  </ol></details>;
}
const taskStatuses = ['جديدة','قيد العمل','مكتملة','مؤجلة'];

// Each page reports once how long it took to be usable: the page's own timings and its API calls, nothing else.
const API_TIMES=[];let lastApiEnd=0;
function reportTiming(page){
  if(!window.performance||!navigator.onLine)return;
  setTimeout(()=>{try{const nav=performance.getEntriesByType('navigation')[0]||{};fetch('/api/timing',{method:'POST',keepalive:true,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({page,ttfb:nav.responseStart,dom:nav.domContentLoadedEventEnd,ready:Math.max(lastApiEnd,nav.domContentLoadedEventEnd||0),apis:API_TIMES.slice(0,20),mobile:matchMedia('(max-width: 840px)').matches})}).catch(()=>{});}catch{}},6000);
}
// The page a signed-in person is looking at, for the administrator's usage log. A page in a background tab counts
// once it is shown, and coming back to an open page after ten minutes counts again. Returns what stops it.
function reportVisit(page){
  let sentAt=0;
  const send=()=>{if(document.visibilityState!=='visible'||Date.now()-sentAt<600_000)return;sentAt=Date.now();fetch('/api/visit',{method:'POST',keepalive:true,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({page})}).catch(()=>{});};
  send();document.addEventListener('visibilitychange',send);
  return()=>document.removeEventListener('visibilitychange',send);
}
// Reads stay in memory for a short while, so moving between pages does not fetch the same data again.
// Any change (a non-GET call) empties it; a poll that must see progress asks with {fresh:true}.
const API_CACHE=new Map(),API_CACHE_MS=30_000,API_NO_CACHE=new Set(['/api/auth/status','/api/push/config']);
function clearApiCache(){API_CACHE.clear();}
async function api(url, options={}) {
  const method=(options.method||'GET').toUpperCase();
  // Every save the team makes ends in one short «حُفظ» at the bottom of the screen; sign-in and alerts set-up do not.
  if(method!=='GET'){clearApiCache();return apiFetch(url,options).then(value=>{if(!/^\/api\/(auth|push|metrics|timing)/.test(String(url)))window.dispatchEvent(new CustomEvent('radar-saved'));return value;});}
  if(options.fresh||API_NO_CACHE.has(String(url).split('?')[0]))return apiFetch(url,options);
  const hit=API_CACHE.get(url);
  if(hit&&Date.now()-hit.at<API_CACHE_MS)return hit.promise;
  const promise=apiFetch(url,options);
  API_CACHE.set(url,{at:Date.now(),promise});
  promise.catch(()=>{if(API_CACHE.get(url)?.promise===promise)API_CACHE.delete(url);});
  return promise;
}
async function apiFetch(url, options={}) {
  const {fresh,...fetchOptions}=options;options=fetchOptions;
  const headers={...(options.headers||{})};
  if(options.body) headers['Content-Type']='application/json';
  let response;const t0=performance.now();
  try{response=await fetch(url,{...options,headers,credentials:'same-origin',cache:'no-store'});}
  catch{throw new Error('تعذّر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.');}
  if(t0<6000&&(!options.method||options.method==='GET')){lastApiEnd=Math.max(lastApiEnd,performance.now());API_TIMES.push({path:String(url).split('?')[0],ms:Math.round(performance.now()-t0)});}
  const payload=await response.json().catch(()=>({}));
  if(response.status===401&&payload.loginUrl){const next=`${location.pathname}${location.search}${location.hash}`;location.href=`${payload.loginUrl}${next&&next!=='/'?`?next=${encodeURIComponent(next)}`:''}`;}
  if(!response.ok){const error=new Error(payload.error||'تعذّر إتمام العملية.');error.status=response.status;error.payload=payload;throw error;}
  return payload;
}
const esc=(value)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function formatDate(value, fallback='غير محدد') {
  if(!value)return fallback;
  const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(String(value));
  const date=new Date(dateOnly?`${value}T12:00:00+03:00`:value);
  return Number.isNaN(date.valueOf())?latinDigits(value):new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{calendar:'gregory',numberingSystem:'latn',timeZone:'Asia/Riyadh',year:'numeric',month:'long',day:'numeric'}).format(date);
}
function latinDigits(value) { return String(value??'').replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)>=0x6f0?digit.charCodeAt(0)-0x6f0:digit.charCodeAt(0)-0x660)); }
function normalizeVisibleText(value) {
  return latinDigits(value).replace(/(?<![\d-])20\d{2}-\d{2}-\d{2}(?![\d-])/g,date=>formatDate(date,date));
}
const formatNumber=value=>new Intl.NumberFormat('en-US',{numberingSystem:'latn'}).format(value);
// Arabic counted nouns: [singular (0 and 1), dual, plural (3–10), accusative singular (11+)].
const COUNT_FORMS={موقع:['موقع','موقعان','مواقع','موقعًا'],'رابط غير صالح':['رابط غير صالح','رابطان غير صالحين','روابط غير صالحة','رابطًا غير صالح'],'عنصر رُصد':['عنصر رُصد','عنصران رُصدا','عناصر رُصدت','عنصرًا رُصد'],'مهمة نشطة':['مهمة نشطة','مهمتان نشطتان','مهام نشطة','مهمة نشطة'],'سجل مالي':['سجل مالي','سجلان ماليان','سجلات مالية','سجلًا ماليًا'],'وثيقة تنتهي':['وثيقة تنتهي','وثيقتان تنتهيان','وثائق تنتهي','وثيقة تنتهي'],'جهة تعرض':['جهة تعرض','جهتان تعرضان','جهات تعرض','جهة تعرض'],مصدر:['مصدر','مصدران','مصادر','مصدرًا'],منحة:['منحة','منحتان','منح','منحة'],جهة:['جهة','جهتان','جهات','جهة'],نافذة:['نافذة','نافذتان','نوافذ','نافذة'],فرصة:['فرصة','فرصتان','فرص','فرصة'],طلب:['طلب','طلبان','طلبات','طلبًا'],مهمة:['مهمة','مهمتان','مهام','مهمة'],سجل:['سجل','سجلان','سجلات','سجلًا'],تبرع:['تبرع','تبرعان','تبرعات','تبرعًا'],
  متطلب:['متطلب','متطلبان','متطلبات','متطلبًا'],يوم:['يوم','يومان','أيام','يومًا'],وثيقة:['وثيقة','وثيقتان','وثائق','وثيقة'],حالة:['حالة','حالتان','حالات','حالة'],مشروع:['مشروع','مشروعان','مشاريع','مشروعًا'],رد:['رد','ردّان','ردود','ردًا'],صفحة:['صفحة','صفحتان','صفحات','صفحة'],
  'وثيقة جاهزة':['وثيقة جاهزة','وثيقتان جاهزتان','وثائق جاهزة','وثيقة جاهزة'],'وثيقة منتهية':['وثيقة منتهية','وثيقتان منتهيتان','وثائق منتهية','وثيقة منتهية'],'وثيقة مسجلة':['وثيقة مسجلة','وثيقتان مسجلتان','وثائق مسجلة','وثيقة مسجلة'],
  'إجابة معتمدة':['إجابة معتمدة','إجابتان معتمدتان','إجابات معتمدة','إجابة معتمدة'],'متابعة متأخرة':['متابعة متأخرة','متابعتان متأخرتان','متابعات متأخرة','متابعة متأخرة'],'مهمة مفتوحة':['مهمة مفتوحة','مهمتان مفتوحتان','مهام مفتوحة','مهمة مفتوحة'],
  'حالة عاجلة':['حالة عاجلة','حالتان عاجلتان','حالات عاجلة','حالة عاجلة'],'جهة جديدة':['جهة جديدة','جهتان جديدتان','جهات جديدة','جهة جديدة'],'جهة بابها مفتوح':['جهة بابها مفتوح','جهتان بابهما مفتوح','جهات بابها مفتوح','جهة بابها مفتوح'],
  'جهة ينقصها':['جهة ينقصها','جهتان ينقصهما','جهات ينقصها','جهة ينقصها'],'فرصة مرصودة لم نتقدم لها':['فرصة مرصودة لم نتقدم لها','فرصتان مرصودتان لم نتقدم لهما','فرص مرصودة لم نتقدم لها','فرصة مرصودة لم نتقدم لها'],
  'طلب أُرسل':['طلب أُرسل','طلبان أُرسلا','طلبات أُرسلت','طلبًا أُرسل'],'طلب مقبول':['طلب مقبول','طلبان مقبولان','طلبات مقبولة','طلبًا مقبولًا'],'طلب ينتظر':['طلب ينتظر','طلبان ينتظران','طلبات تنتظر','طلبًا ينتظر'],
  'رفض بلا سبب':['رفض بلا سبب','طلبان مرفوضان بلا سبب','طلبات مرفوضة بلا سبب','طلبًا مرفوضًا بلا سبب'],'مشروع مكتمل':['مشروع مكتمل','مشروعان مكتملان','مشاريع مكتملة','مشروعًا مكتملًا']};
// `genitive`: after a preposition («بعد يومين», «من طلبين»).
function countLabel(n,noun,genitive=false) { const [one,two,few,many]=COUNT_FORMS[noun]||[noun,noun,noun,noun],value=Number(n)||0;if(value===2)return genitive?two.replace(/ان(?= |$)/g,'ين'):two;const mod=value%100;return `${formatNumber(value)} ${mod<3?one:mod<=10?few:many}`; }
// Sentences built on the server say «4 يوم»; this puts the noun in the form its number asks for.
const COUNT_PATTERN=new RegExp(`((?:بعد|منذ|قبل|من|خلال) )?(?<![\\d.,/-])(\\d+) (${Object.keys(COUNT_FORMS).sort((a,b)=>b.length-a.length).join('|')})(?![\\u0600-\\u06FF])`,'g');
function countText(text) { return String(text??'').replace(COUNT_PATTERN,(_,before='',n,noun)=>before+countLabel(n,noun,Boolean(before))); }
function compactDisplay(value,max=92) { const clean=String(value||'').replace(/\s+/g,' ').trim();return clean.length>max?`${clean.slice(0,max-1).trimEnd()}…`:clean; }
function removeRepeatedRuns(value) { const words=String(value||'').split(/\s+/).filter(Boolean),seen=new Map();for(let i=0;i<=words.length-12;i++){const key=words.slice(i,i+10).join(' '),previous=seen.get(key);if(previous!==undefined){let length=10;while(previous+length<words.length&&i+length<words.length&&words[previous+length]===words[i+length])length++;if(length>=16){words.splice(i,length);seen.clear();i=-1;continue;}}else seen.set(key,i);}return words.join(' '); }
function cleanOpportunityText(value,title='',catalog=false) {
  const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  let clean=String(value||'')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(all,entity)=>{
      if(entity[0]==='#'){
        const point=entity[1].toLowerCase()==='x'?parseInt(entity.slice(2),16):parseInt(entity.slice(1),10);
        return Number.isFinite(point)?String.fromCodePoint(point):all;
      }
      return entities[entity.toLowerCase()]||all;
    })
    .replace(/<!--[^]*?-->/g,' ')
    .replace(/<(script|style|noscript|svg)\b[^>]*>[^]*?<\/\1\s*>/gi,' ')
    .replace(/\b(?:class|style)\s*=\s*["'][^"']*["']\s*>?/gi,' ')
    .replace(/<[^>]*>/g,' ')
    .replace(/\b(?:article|section|div|span)\s*>?/gi,' ')
    .replace(/\bdga-prd__[\w-]+\b/gi,' ')
    .replace(/(?:ابدأ الخدمة|تقييم الخدمة|Skip to content)/gi,' ')
    .replace(/[<>]/g,' ')
    .replace(/[\u200e\u200f\u202a-\u202e]/g,' ')
    .replace(/\s+/g,' ').trim();
  if(title){
    const titleAt=clean.lastIndexOf(title);
    if(titleAt>=0)clean=clean.slice(titleAt+title.length).trim();
    else if(clean.startsWith(title))clean=clean.slice(title.length).trim();
  }
  clean=clean.replace(/^[-–—|·\s]+/,'').replace(/^(?:حالة الصفحة الرسمية:\s*)/i,'').trim();
  if(catalog){const email=clean.search(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);if(email>=0)clean=clean.slice(0,email).trim();}
  clean=removeRepeatedRuns(clean);
  const seen=new Set();
  return clean.split(/(?<=[.!؟])\s+/).map(sentence=>sentence.trim()).filter(sentence=>sentence&&!seen.has(sentence)&&seen.add(sentence)).join(' ');
}
function sourceErrorLabel(error) {
  const value=String(error||'').toUpperCase();
  if(/\b403\b/.test(value))return 'الموقع رفض الفحص الآلي؛ راجع الصفحة يدويًا.';
  if(/UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|TIMEOUT/.test(value))return 'انتهت مهلة الاتصال؛ أعد الفحص لاحقًا.';
  if(/CERT|TLS|LEAF_SIGNATURE/.test(value))return 'تعذر التحقق من شهادة أمان الموقع؛ لا يتجاوز النظام هذا التحقق.';
  return 'تعذر الاتصال بالمصدر؛ راجعه يدويًا وأعد الفحص.';
}
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date());
function taskDeadline(value,status) {
  if(!value||status==='مكتملة')return null;
  const current=today();
  if(value<current)return {label:'متأخرة',tone:'red'};
  if(value===current)return {label:'مستحقة اليوم',tone:'amber'};
  const tomorrow=new Date(`${current}T12:00:00Z`);tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  if(value===tomorrow.toISOString().slice(0,10))return {label:'مستحقة غدًا',tone:'amber'};
  return null;
}
const projectBriefFields=['projectSummary','targetBeneficiaries','expectedImpact','duration','budgetBreakdown','costSource','costSourceCheckedAt','serviceProvider','serviceCapacity','projectOwner'];
const projectBriefScore=need=>projectBriefFields.filter(key=>String(need?.[key]||'').trim()).length;
const hasAmount=amount=>amount!==null&&amount!==undefined&&amount!=='';
const hasEvidenceDate=value=>/^20\d{2}-\d{2}-\d{2}$/.test(String(value||''));
const hasRequiredAmountEvidence=need=>hasAmount(need?.requiredAmount)&&Boolean(String(need?.costSource||'').trim())&&hasEvidenceDate(need?.costSourceCheckedAt);
const hasAvailableAmountEvidence=need=>hasAmount(need?.availableAmount)&&Boolean(String(need?.availableAmountSource||'').trim())&&hasEvidenceDate(need?.availableAmountCheckedAt);
const isQalbiStoreProject=need=>String(need?.sourceUrl||'').startsWith('https://qalbi-store.sa/');
// A need that mirrors a published case in the Qalbi platform (the link fills title, amounts and stage).
const isQalbiCase=need=>Boolean(need?.qalbi?.code);
const qalbiStoreProjectCatalog=[
  {name:'مشروع عمليات جراحة القلب',category:'مشروع صحي · المتجر الإلكتروني',projectSummary:'مشروع تبرع منشور في متجر جمعية قلبي لدعم عمليات جراحة القلب. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.',sourceStatus:'ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'},
  {name:'مشروع عيادة القلب الاستشارية',category:'مشروع صحي · المتجر الإلكتروني',projectSummary:'مشروع تبرع منشور في متجر جمعية قلبي لدعم عيادة القلب الاستشارية. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.',sourceStatus:'ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'},
  {name:'مشروع قسطرة القلب',category:'مشروع صحي · المتجر الإلكتروني',projectSummary:'مشروع تبرع منشور في متجر جمعية قلبي لدعم خدمات قسطرة القلب. نطاق التنفيذ، الفجوة الحالية، ومؤشرات المشروع تحتاج تأكيدًا من الفريق.',sourceStatus:'ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'},
  {name:'مبادرة كفالة حالة',category:'مبادرة دعم صحي · المتجر الإلكتروني',projectSummary:'مبادرة تبرع منشورة في متجر جمعية قلبي لكفالة حالة. الفئة المستفيدة، شروط الكفالة، والفجوة الحالية تحتاج تأكيدًا من الفريق.',sourceStatus:'ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب'},
  {name:'الزكاة',category:'قناة تبرع · المتجر الإلكتروني',projectSummary:'قناة الزكاة معروضة في متجر جمعية قلبي. تُسجل هنا كقناة دعم منشورة، ويجب التحقق من ضوابط الصرف والمشاريع المؤهلة قبل الربط بأي طلب.',sourceStatus:'ظاهر في المتجر عند الرصد؛ ضوابط الصرف تحتاج تأكيدًا'},
  {name:'تبرع عام',category:'قناة تبرع · المتجر الإلكتروني',projectSummary:'قناة التبرع العام معروضة في متجر جمعية قلبي. وجهة التخصيص والأرصدة المتاحة تحتاج تأكيدًا من الفريق المالي قبل احتسابها ضمن تمويل مشروع.',sourceStatus:'ظاهر في المتجر عند الرصد؛ التخصيص يحتاج تأكيدًا'},
  {name:'عمليات الأطفال',category:'مسار تبرع صحي · المتجر الإلكتروني',projectSummary:'مسار للتبرع لعمليات الأطفال ظاهر في متجر جمعية قلبي. لا تُنقل أسماء الحالات أو معلوماتها الطبية إلى المرصد؛ يؤكد الفريق الحالات المؤهلة والمبلغ المتبقي.',sourceStatus:'المسار ظاهر في المتجر؛ الحملات الفردية وحالتها تحتاج تأكيدًا',sourceUrl:'https://qalbi-store.sa/-/c1221953451'},
  {name:'عمليات كبار السن',category:'مسار تبرع صحي · المتجر الإلكتروني',projectSummary:'مسار تبرع لعمليات كبار السن ظاهر في واجهة متجر جمعية قلبي. لا تتوفر في الرصد قيمة الفجوة أو تاريخ الإغلاق؛ تأكيد الفريق مطلوب.',sourceStatus:'المسار ظاهر في المتجر عند الرصد؛ تأكيد الاستمرار مطلوب',sourceUrl:'https://qalbi-store.sa/'},
  {name:'الحالات العلاجية الطارئة (مجموعة)',category:'مجموعة حملات صحية · المتجر الإلكتروني',projectSummary:'المتجر يعرض قسمًا للحالات العلاجية الطارئة. يسجل المرصد القسم كمجموعة دون استيراد أسماء المرضى أو تفاصيلهم الصحية؛ راجع المتجر والفريق لتحديد الحالات النشطة والفجوات.',sourceStatus:'قسم الحالات ظاهر؛ حالة الحملات الفردية تتغير وتحتاج تحققًا',sourceUrl:'https://qalbi-store.sa/-/c243657904'},
];
const qalbiStoreProjectsUrl='https://qalbi-store.sa/latest-products';
const textSearch=(row,query)=>JSON.stringify(row).toLocaleLowerCase('ar').includes(query.trim().toLocaleLowerCase('ar'));
function TextWithLinks({children}) { const value=String(children??''),parts=value.split(/(https?:\/\/[^\s<>"']+)/g);return <>{parts.map((part,index)=>{if(!/^https?:\/\//i.test(part))return part;const url=part.replace(/[),.،؛!?]+$/,'');return <React.Fragment key={`${index}-${url}`}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a>{part.slice(url.length)}</React.Fragment>;})}</>; }

function Icon({name,size=20}) {
  const common={width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true};
  const paths={
    heart:<><path d="M12 20.5c-4.6-3.3-8.5-6.6-8.5-10.6 0-2.7 2-4.6 4.5-4.6 1.7 0 3.1.9 4 2.3.9-1.4 2.3-2.3 4-2.3 2.5 0 4.5 1.9 4.5 4.6 0 4-3.9 7.3-8.5 10.6Z"/><path d="M7 12.5h2.6l1.2-2 1.9 4 1.3-2h3"/></>,
    home:<><path d="M2.5 11 12 3l9.5 8"/><path d="M5 9.4V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9.4"/><path d="M12 18.8c-1.7-1.2-3-2.4-3-3.7 0-1.1.8-1.9 1.6-1.9.7 0 1.2.5 1.4 1.1.2-.6.7-1.1 1.4-1.1.8 0 1.6.8 1.6 1.9 0 1.3-1.3 2.5-3 3.7Z" fill="currentColor" stroke="none"/></>,
    building:<><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2m2 0h2M9 11h2m2 0h2M9 15h2m2 0h2M10 21v-3h4v3"/></>,
    calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="m9 15 2 2 4-4"/></>,
    clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    bell:<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
    radar:<><circle cx="12" cy="12" r="9"/><path d="M12 3v9l6 6"/><path d="M7 17a7 7 0 0 1 10-10"/></>,
    send:<><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
    check:<><path d="m5 12 4 4L19 6"/><circle cx="12" cy="12" r="9"/></>,
    plus:<><circle cx="12" cy="12" r="9"/><path d="M12 8v8m-4-4h8"/></>,
    document:<><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v6h5M10 13h6m-6 4h6"/></>,
    people:<><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    chart:<><path d="M4 19V5m0 14h17"/><path d="m7 15 4-4 3 2 5-6"/></>,
    search:<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
    logout:<><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></>,
    more:<><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    arrow:<><path d="M19 12H5m7 7-7-7 7-7"/></>,
    external:<><path d="M14 3h7v7m0-7-9 9"/><path d="M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6"/></>,
    close:<><path d="m18 6-12 12M6 6l12 12"/></>,
    chevron:<><path d="m6 9 6 6 6-6"/></>,
    filter:<><path d="M4 6h16M7 12h10M10 18h4"/></>,
    phone:<><path d="M21 16.4v3a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-8.5-3 19.3 19.3 0 0 1-6-6 19.6 19.6 0 0 1-3-8.6A2 2 0 0 1 3.3 1.6h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L7.3 9.5a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/></>,
    mail:<><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="m3 7 9 6 9-6"/></>,
    globe:<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/></>,
    chat:<><path d="M20.5 11.6a8.3 8.3 0 0 1-12.3 7.3L3.5 20.5l1.6-4.5a8.3 8.3 0 1 1 15.4-4.4Z"/></>,
  };
  return <svg {...common}>{paths[name]||paths.document}</svg>;
}

const HEART_PATH='M50 88 C 22 66, 6 50, 6 31 C 6 17, 16 8, 28 8 C 37 8, 45 13, 50 21 C 55 13, 63 8, 72 8 C 84 8, 94 17, 94 31 C 94 50, 78 66, 50 88 Z';
function HeartArt({level=0.3,size=180,beat=true}) {
  const fill=Math.max(0.12,Math.min(1,level)),done=level>=1,y=88-80*fill;
  return <svg className={`heart-art${beat?' beating':''}`} width={size} height={size} viewBox="0 0 100 96" aria-hidden="true">
    <defs><clipPath id="qh-clip"><path d={HEART_PATH}/></clipPath>
      <linearGradient id="qh-liquid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={done?'#F3E6CC':'#F2977D'}/><stop offset="1" stopColor={done?'#D4A65A':'#C44D33'}/></linearGradient></defs>
    <path d="M-40 52 H28 L33 44 L38 52 H42 L47 24 L53 66 L57 52 H140" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round"/>
    <path d={HEART_PATH} fill="rgba(255,255,255,.12)"/>
    <g clipPath="url(#qh-clip)"><path className="heart-wave" d={`M-20 ${y} Q 5 ${y-4} 30 ${y} T 80 ${y} T 130 ${y} V 100 H -20 Z`} fill="url(#qh-liquid)"/></g>
    <path d={HEART_PATH} fill="none" stroke="rgba(255,255,255,.88)" strokeWidth="3.2" strokeLinejoin="round"/>
  </svg>;
}
// Same motion as the app's CountUp: numbers rise from zero over 1.1s with an ease-out; Reduce Motion shows the value at once.
function CountUp({value}) {
  const target=Number(String(value).replace(/,/g,'')), isNum=typeof value==='number'||(/^[\d,]+$/.test(String(value))&&Number.isFinite(target));
  const [shown,setShown]=useState(isNum?0:value);
  useEffect(()=>{
    if(!isNum){setShown(value);return;}
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||target===0){setShown(target);return;}
    let raf,start;const step=t=>{start??=t;const k=Math.min(1,(t-start)/1100),e=1-Math.pow(1-k,3);setShown(Math.round(target*e));if(k<1)raf=requestAnimationFrame(step);};
    raf=requestAnimationFrame(step);return()=>cancelAnimationFrame(raf);
  },[value]);
  if(!isNum) return value;
  return <span className="count-up" aria-label={target.toLocaleString('en-US')}><span aria-hidden="true">{Number(shown).toLocaleString('en-US')}</span></span>;
}
// The app's case-card heart on a light card: a teal outline filled with coral liquid to the share covered.
function MiniHeart({level=0,size=30}) {
  const id=useId().replace(/:/g,''),fill=Math.max(0,Math.min(1,level)),y=88-80*fill;
  return <svg className="mini-heart" width={size} height={size} viewBox="0 0 100 96" aria-hidden="true">
    <defs><clipPath id={`mh${id}`}><path d={HEART_PATH}/></clipPath><linearGradient id={`mg${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F2977D"/><stop offset="1" stopColor="#C44D33"/></linearGradient></defs>
    <path d={HEART_PATH} fill="rgba(11,93,87,.07)"/>
    {fill>0&&<rect x="0" y={y} width="100" height={96-y} fill={`url(#mg${id})`} clipPath={`url(#mh${id})`}/>}
    <path d={HEART_PATH} fill="none" stroke="var(--teal)" strokeWidth="6" strokeLinejoin="round"/>
  </svg>;
}
function PulseHero({eyebrow,value,unit,line,caption,level}) {
  return <section className="pulse-hero" aria-label={eyebrow}>
    <div className="pulse-hero-art"><HeartArt level={level} size={210}/></div>
    <div className="pulse-hero-text"><span className="pulse-chip"><span className="pulse-dot"/>{eyebrow}</span><strong className="pulse-value"><CountUp value={value}/></strong><span className="pulse-unit">{unit}</span><hr/><span className="pulse-line">{line}</span><small>{caption}</small></div>
  </section>;
}
function Brand({compact=false}) { return <a href="/index.html" className={`brand${compact?' compact':''}`}><span className="logo-tile"><img src="/logo.jpg" alt="شعار جمعية رعاية مرضى القلب (قلبي)"/></span><span className="brand-text"><strong>قلبي</strong><small>مرصد الفرص</small></span></a>; }
function Button({children,variant='secondary',...props}) { return <button className={`button ${variant}`} {...props}>{children}</button>; }
function Tag({children,tone='muted',...props}) { return <span className={`tag ${tone}`} {...props}>{children}</span>; }
/** Actions used rarely and hard to undo (delete) sit behind «⋯», away from the daily buttons. */
function RowMenu({children}) {
  const ref=useRef(null);
  useEffect(()=>{const close=event=>{const el=ref.current;if(!el?.open)return;if(event.type==='keydown'){if(event.key==='Escape'){el.open=false;el.querySelector('summary').focus();}}else if(!el.contains(event.target)||event.target.closest('.row-menu-list'))el.open=false;};document.addEventListener('click',close);document.addEventListener('keydown',close);return()=>{document.removeEventListener('click',close);document.removeEventListener('keydown',close);};},[]);
  return <details ref={ref} className="row-menu"><summary className="button" aria-label="خيارات أخرى" title="خيارات أخرى"><Icon name="more" size={18}/></summary><div className="row-menu-list">{children}</div></details>;
}
/** A long page's section, folded until needed. A link to it, or to anything inside it, opens it. */
function Fold({id,title,meta,description,open=false,children}) {
  const ref=useRef(null);
  useEffect(()=>{const show=()=>{const el=ref.current,target=location.hash.length>1&&document.getElementById(location.hash.slice(1));if(el&&target&&el.contains(target)){el.open=true;target.scrollIntoView({block:'start'});}};show();window.addEventListener('hashchange',show);return()=>window.removeEventListener('hashchange',show);},[]);
  return <details ref={ref} id={id} className="card fold" open={open||undefined}><summary className="card-header"><h2>{title}</h2>{meta&&<span className="fold-meta">{meta}</span>}</summary>{description&&<p className="fold-about">{description}</p>}{children}</details>;
}
/** While a page loads: grey blocks in the shape of what is coming. */
const SKELETONS={
  today:['hero','title','big','row','row','row','card'],
  list:['title','tiles','bar','card','card','card'],
  cards:['card','card','card'],
  rows:['row','row','row','row'],
  calendar:['title','events','card'],
  report:['title','line','tiles','section','section'],
};
function Skeleton({kind='list'}) {
  return <div className="skel" role="status" aria-busy="true" aria-label="جارٍ التحميل">{SKELETONS[kind].map((part,index)=>part==='tiles'?<div key={index} className="sk-tiles"><i/><i/><i/><i/></div>:part==='events'?<div key={index} className="sk-events">{[0,1,2,3].map(n=><React.Fragment key={n}><i/><i/></React.Fragment>)}</div>:<i key={index} className={`sk-${part}`}/>)}</div>;
}
const isZero=value=>value===0||value==='0';
// A figure that holds words («غير مسجل») instead of a number: shown quieter, so a missing value does not read like a result.
const isWord=value=>typeof value==='string'&&!/\d/.test(value);
/** One colour per meaning, on every page: amber = our turn, teal = sent and moving, green = done, grey = ended or not started. Red is kept for what is late or broken. */
const stageTone=status=>({'قيد التجهيز':'amber','تم التقديم':'teal','قيد المراجعة':'teal','مقبول':'green'})[status]||'muted';
function Stat({label,value,note,icon}) { return <article className="stat-card"><div className="stat-heading">{icon&&<Icon name={icon} size={17}/>}<span>{label}</span></div><strong><CountUp value={value}/></strong>{note&&<small>{note}</small>}</article>; }
function PageTitle({title,description,action}) { const long=typeof description==='string'&&description.length>70;return <div className="page-title"><div><div className="eyebrow">مرصد فرص قلبي</div><h1>{title}</h1>{description&&!long&&<p>{description}</p>}{long&&<details className="q-howto q-page-about"><summary><b>عن هذه الصفحة</b></summary><p>{description}</p></details>}</div>{action&&<div className="page-action">{action}</div>}</div>; }
function Notice({children,tone='amber'}) { return <div className={`notice ${tone}`} role="note">{children}</div>; }
function Card({title,description,action,children,className='',id}) { const long=typeof description==='string'&&description.length>60;return <section id={id} className={`card ${className}`}><header className="card-header"><div className={long?'q-head-about':undefined}>{title&&<h2>{title}</h2>}{description&&!long&&<p>{description}</p>}{long&&<details className="q-about"><summary aria-label={`عن ${title||'هذا القسم'}`} title="التفاصيل"><QIcon name="about" size={18}/></summary><p>{description}</p></details>}</div>{action}</header>{children}</section>; }
/** A number tile that opens a page or filter (Impact figure tile as a link). */
const STANDING_KEYS=['apply','closed','contact','nosite'];
const STANDING_TONES={apply:'teal',closed:'grey',contact:'sand',nosite:'red'};
/**
 * «أين تقف…»: a total split into buckets that always add up to it, with a bar and one tile per bucket. Each tile is a
 * link (href) or a button (onClick, pressed). Used by «اليوم» for funders and by «الفرص» for opportunities.
 */
function StandingBoard({title,subtitle,buckets,note}) {
  return <section className="standing-card" aria-label={title}><div className="standing-head"><h2>{title}</h2><span>{subtitle}</span></div>
    <div className="standing-bar" aria-hidden="true">{buckets.map(b=>b.count>0&&<i key={b.key} className={`tone-${b.tone}`} style={{flexGrow:b.count}}/>)}</div>
    <div className="q-figures four standing-figures">{buckets.map(b=>{const inner=<><b className={isZero(b.count)?'is-zero':undefined}><CountUp value={b.count}/></b><span>{b.label}</span>{b.note&&<small>{b.note}</small>}</>;return b.href?<a key={b.key} className={`q-figure is-action tone-${b.tone}`} href={b.href} title={b.title||b.label}>{inner}</a>:<button key={b.key} type="button" className={`q-figure is-action tone-${b.tone}${b.pressed?' is-pressed':''}`} aria-pressed={Boolean(b.pressed)} onClick={b.onClick} title={b.title||b.label}>{inner}</button>;})}</div>
    {note&&<p className="standing-note">{note}</p>}</section>;
}
function FigureLink({value,label,href,note,title}) { return <a className={`q-figure is-action${isZero(value)?' is-zero':''}${isWord(value)?' is-text':''}`} href={href} title={title||label}><b><CountUp value={value}/></b><span>{label}</span>{note&&<small>{note}</small>}</a>; }
// The app's empty states: an outline heart waiting to be filled, a short line, and the next step when there is one.
function SaveToast(){
  const [on,setOn]=useState(false);
  useEffect(()=>{let t;const show=()=>{setOn(true);clearTimeout(t);t=setTimeout(()=>setOn(false),2200);};window.addEventListener('radar-saved',show);return()=>{window.removeEventListener('radar-saved',show);clearTimeout(t);};},[]);
  return <div className={`save-toast${on?' is-on':''}`} role="status" aria-live="polite">{on?'حُفظ ✓':''}</div>;
}
function Empty({title,children,action}) { return <div className="empty-state"><svg className="empty-heart" width="38" height="36" viewBox="0 0 100 96" aria-hidden="true"><path d={HEART_PATH} fill="none" stroke="currentColor" strokeWidth="6" strokeLinejoin="round"/></svg><div>{title&&<strong>{title}</strong>}{children}</div>{action}</div>; }
function SearchBox({value,onChange,placeholder='ابحث في هذه الصفحة',onSubmit}) { return <label className="search-box"><Icon name="search" size={18}/><input value={value} onChange={e=>onChange(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&onSubmit)onSubmit();}} placeholder={placeholder} aria-label={placeholder}/>{value&&<button type="button" onClick={()=>onChange('')} aria-label="مسح البحث"><Icon name="close" size={15}/></button>}</label>; }
function LinkButton({href,children,variant='secondary'}) { return <a href={href} className={`button ${variant}`}>{children}</a>; }
// ---- Qalbi app component kit (ported from the Qalbi iPhone app: Theme.swift, Components.swift, CasesView,
// CaseDetailView, Journey, Impact, DonateFlow). One set of components and CSS (src/qalbi-kit.css) for every page.
function QIcon({name,size=20,filled=false}) {
  const raw=useId(),id=`qm${raw.replace(/[^a-z0-9]/gi,'')}`,L=QALBI_GLYPHS[name]?.[filled?1:0];
  if(!L)return null;
  const stroke={fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round'};
  const cut=L.gap||L.hole||L.knock,back=<>{L.fill&&<path d={L.fill} fill="currentColor"/>}{L.line&&<path d={L.line} {...stroke}/>}</>;
  return <svg className="qi" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {cut&&<mask id={id} maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28"><rect x="-2" y="-2" width="28" height="28" fill="#fff"/>{L.gap&&<path d={L.gap} fill="#000" stroke="#000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round"/>}{L.hole&&<path d={L.hole} fill="#000"/>}{L.knock&&<path d={L.knock} fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>}</mask>}
    {cut?<g mask={`url(#${id})`}>{back}</g>:back}
    {L.frontFill&&<path d={L.frontFill} fill="currentColor"/>}{L.frontLine&&<path d={L.frontLine} {...stroke}/>}
  </svg>;
}
/** Pill (Components.swift): a capsule label. tone: teal (default), ok, warn, urgent, muted, solid. */
function Chip({children,tone='teal',icon,qicon,title,className=''}) { return <span className={`q-chip ${tone} ${className}`} title={title}>{qicon?<QIcon name={qicon} size={14}/>:icon?<Icon name={icon} size={14}/>:null}<span>{children}</span></span>; }
/** Figure tile (Impact.swift): a big number over a short muted label. Optionally a button that applies a filter. */
function FigureTile({value,label,title,onClick,pressed,unit,note}) {
  const body=<><b><CountUp value={value}/>{unit&&<small className="q-unit"> {unit}</small>}</b><span>{label}</span>{note&&<small>{note}</small>}</>;
  return onClick?<button type="button" className={`q-figure is-action${pressed?' is-on':''}${isZero(value)?' is-zero':''}${isWord(value)?' is-text':''}`} title={title} aria-pressed={Boolean(pressed)} onClick={onClick}>{body}</button>:<div className={`q-figure${isZero(value)?' is-zero':''}${isWord(value)?' is-text':''}`} title={title}>{body}</div>;
}
/** Filter chips (CasesView.swift): capsules; the chosen one is solid teal. */
function FilterChips({label,options,value,onChange}) {
  // Keep the chosen chip in view when the row scrolls sideways (e.g. arriving from a link with a filter already set).
  const ref=useRef(null);
  useEffect(()=>{const row=ref.current,chip=row?.querySelector('.is-on');if(row&&chip&&row.scrollWidth>row.clientWidth){const r=row.getBoundingClientRect(),c=chip.getBoundingClientRect();if(c.left<r.left||c.right>r.right)row.scrollLeft+=c.left-r.left-(r.width-c.width)/2;}},[value]);
  return <div ref={ref} className="q-filter-chips" role="group" aria-label={label}>{options.map(([key,text,count])=><button key={key} type="button" className={`q-filter-chip${value===key?' is-on':''}`} aria-pressed={value===key} onClick={()=>onChange(key)}>{text}{count!==undefined&&<span className="q-count">{formatNumber(count)}</span>}</button>)}</div>;
}
/** Section header (HomeView/Impact): a heading with an optional action on the far side. */
function SectionHead({title,id,action,children}) { return <div className="q-sec-head"><div><h2 id={id}>{title}</h2>{children&&<p>{children}</p>}</div>{action}</div>; }
/** Journey timeline (Journey.swift): steps with a dot and a connecting line; reached steps are teal, the current one pulses. */
function Journey({steps,label}) {
  return <ol className="q-journey" aria-label={label}>{steps.map((step,index)=><li key={index} className={step.state} aria-current={step.state==='now'?'step':undefined}><span className="q-j-dot"><QIcon name={step.icon} size={20} filled={step.state==='done'}/></span><div className="q-j-text"><b>{step.title}</b>{step.state==='now'&&<span className="q-j-now">الآن</span>}{step.detail&&<p>{step.detail}</p>}{step.date&&<span className="q-j-date">{step.date}</span>}</div></li>)}</ol>;
}
/** A titled block inside a details area (CaseDetailView sections). */
function DetailSection({title,icon,children,wide=false}) { return <section className={`q-detail-sec${wide?' wide':''}`}><h4>{icon&&<QIcon name={icon} size={18}/>}{title}</h4>{children}</section>; }
/** The first few rows, then «عرض N أخرى» (details on demand). */
function ShowMore({items,limit=4,className,as:Wrap='div',children,expand=false}) { const [all,setAll]=useState(Boolean(expand)),shown=all?items:items.slice(0,limit);useEffect(()=>{if(expand)setAll(true);},[expand]);return <><Wrap className={className}>{shown.map(children)}</Wrap>{items.length>limit&&<button type="button" className="q-more" aria-expanded={all} onClick={()=>setAll(value=>!value)}>{all?'عرض أقل':`عرض ${formatNumber(items.length-limit)} أخرى`}<Icon name="chevron" size={15}/></button>}</>; }

// Links between the radar's own pages change the page in place: the data already loaded stays, nothing reloads.
function inAppTarget(event){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return null;
  const a=event.target.closest?.('a[href]');
  if(!a||a.hasAttribute('download')||(a.target&&a.target!=='_self'))return null;
  const url=new URL(a.href,location.href);
  if(url.origin!==location.origin)return null;
  if(!(url.pathname==='/'||/^\/[a-z-]+\.html$/.test(url.pathname))||/^\/(login|windows)\.html$/.test(url.pathname))return null;
  if(url.pathname===location.pathname&&url.search===location.search&&url.hash)return null;
  return url;
}
function App() {
  const [here,setHere]=useState(()=>location.pathname+location.search);
  const path=here.split('?')[0];
  const slug=path.split('/').pop().replace(/\.html$/,'');
  const page=slug==='login'?'login':!slug||slug==='index'?'home':slug==='organizations'?'orgs':slug==='windows'?'opportunities':slug;
  // «نوافذ الجهات» was folded into the funders page («أين تقف الجهة»); old links land there.
  if(slug==='windows'||new URLSearchParams(location.search).get('view')==='windows'){location.replace('/organizations.html?standing=apply');return null;}
  const [auth,setAuth]=useState(null),[data,setData]=useState([]),[workspace,setWorkspace]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [moreOpen,setMoreOpen]=useState(false);
  const loadedAt=useRef(Date.now());
  useEffect(()=>{
    const go=()=>{setHere(location.pathname+location.search);setMoreOpen(false);document.querySelectorAll('details.tabs-more[open]').forEach(d=>{d.open=false;});
      // Data older than a minute is refreshed quietly after the page changes; what is on screen stays meanwhile.
      if(Date.now()-loadedAt.current>60_000){loadedAt.current=Date.now();Promise.all([api('/api/donors',{fresh:true}),api('/api/workspace',{fresh:true})]).then(([d,w])=>{setData(d);setWorkspace(w);}).catch(()=>{});}};
    const onClick=event=>{const url=inAppTarget(event);if(!url)return;event.preventDefault();if(url.pathname+url.search!==location.pathname+location.search)history.pushState(null,'',url.pathname+url.search+url.hash);go();window.scrollTo(0,0);};
    document.addEventListener('click',onClick);window.addEventListener('popstate',go);
    return()=>{document.removeEventListener('click',onClick);window.removeEventListener('popstate',go);};
  },[]);
  useEffect(()=>{
    const root=document.getElementById('root');
    if(!root)return;
    document.querySelectorAll('input[type="date"]').forEach(input=>{input.lang='en-GB';input.dir='ltr';});
    const normalizeNode=node=>{
      if(node.nodeType===Node.TEXT_NODE){const next=normalizeVisibleText(node.nodeValue);if(next!==node.nodeValue)node.nodeValue=next;return;}
      if(node.nodeType!==Node.ELEMENT_NODE)return;
      if(node.matches?.('input[type="date"]')){node.lang='en-GB';node.dir='ltr';}
      else if(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement){const next=normalizeVisibleText(node.value);if(next!==node.value)node.value=next;}
      for(const attr of ['title','aria-label','placeholder'])if(node.hasAttribute(attr)){const next=normalizeVisibleText(node.getAttribute(attr));if(next!==node.getAttribute(attr))node.setAttribute(attr,next);}
      node.childNodes.forEach(normalizeNode);
    };
    normalizeNode(root);
    const observer=new MutationObserver(records=>records.forEach(record=>{
      if(record.type==='characterData'||record.type==='attributes')normalizeNode(record.target);
      else record.addedNodes.forEach(normalizeNode);
    }));
    observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','aria-label','placeholder']});
    const onInput=event=>{
      const input=event.target;
      if(!(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement)||input.type==='date')return;
      const start=input.selectionStart,end=input.selectionEnd,next=normalizeVisibleText(input.value);
      if(next!==input.value){input.value=next;if(start!==null&&end!==null)input.setSelectionRange(start,end);}
    };
    root.addEventListener('input',onInput,true);
    return()=>{observer.disconnect();root.removeEventListener('input',onInput,true);};
  },[]);
  useEffect(()=>{if(page!=='login')reportTiming(page);},[]);
  const signedInNow=Boolean(auth?.authenticated&&!auth.open);
  useEffect(()=>{if(page!=='login'&&signedInNow)return reportVisit(names[page]||EXTRA_PAGES[page]?page:'');},[page,signedInNow]);
  useEffect(()=>{document.title=`${page==='login'?'تسجيل الدخول':names[page]||EXTRA_PAGES[page]||'الصفحة غير موجودة'} | مرصد فرص قلبي`;},[page]);
  const reloadWorkspace=async()=>{const next=await api('/api/workspace');setWorkspace(next);return next;};
  const reloadDonors=async()=>{const next=await api('/api/donors');setData(next);return next;};
  const mutate=async(url,method='POST',body)=>api(url,{method,body:JSON.stringify(body)});
  useEffect(()=>{let active=true;api('/api/auth/status').then(async state=>{if(!active)return;setAuth(state);if(page==='login'||!state.authenticated){setLoading(false);return;}const [donors,db]=await Promise.all([api('/api/donors'),api('/api/workspace')]);if(active){setData(donors);setWorkspace(db);setLoading(false);}}).catch(e=>{if(active){setError(e.message);setLoading(false);}});return()=>{active=false;};},[]);
  useEffect(()=>{const close=e=>{if(e.key==='Escape')setMoreOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[]);
  if(page==='login'&&!loading&&auth?.open===false&&!auth.authenticated)return <SignIn auth={auth}/>;
  if(page==='login'&&!loading){location.replace('/');return null;}
  if(loading)return <main className="loading-page"><div className="splash-heart"><HeartArt level={0.45} size={150}/></div><strong className="splash-name">قلبي</strong><p>نبضٌ يستحق أن يستمر</p></main>;
  if(error)return <main className="loading-page"><h1>تعذّر تحميل المنصة</h1><p role="alert">{error}</p><button type="button" className="button secondary" onClick={()=>location.reload()}>إعادة المحاولة</button></main>;
  if(!auth?.authenticated){location.href='/login.html';return null;}
  const title=names[page]||EXTRA_PAGES[page]||'الصفحة غير موجودة';
  const contentProps={data,workspace,setWorkspace,reloadWorkspace,reloadDonors,mutate};
  // The oversight account starts on «متابعة العمليات»: it follows the work, it does not do it.
  if(auth?.role==='viewer'&&page==='home'){location.replace('/operations.html');return null;}
  return <Shell page={page} title={title} moreOpen={moreOpen} setMoreOpen={setMoreOpen} auth={auth}>
    {auth?.role==='viewer'&&<p className="viewer-banner" role="note">حساب متابعة: ترى كل شيء ولا تغيّر شيئًا. التعديل من حساب موظف الرصد.</p>}
    <React.Fragment key={here}>
    {page==='operations'&&<Operations/>}
    {page==='usage'&&<UsageLog/>}
    {page==='home'&&<><Welcome/><TodayFocus {...contentProps}/></>}
    {page==='calendar'&&<CalendarPage/>}
    {page==='archive'&&<ArchivePage/>}
    {page==='orgs'&&<Organizations {...contentProps}/>}
    {page==='opportunities'&&<Opportunities {...contentProps}/>}
    {page==='applications'&&<Applications {...contentProps} mutate={mutate}/>}
    {page==='tasks'&&<Tasks {...contentProps}/>}
    {page==='needs'&&<Needs {...contentProps}/>}
    {page==='requirements'&&<Requirements {...contentProps}/>}
    {page==='partners'&&<Partners {...contentProps}/>}
    {page==='gifts'&&<Gifts {...contentProps}/>}
    {page==='reports'&&<Reports {...contentProps}/>}
    {page==='board'&&<BoardReport/>}
    {page==='organization'&&<OrganizationDetail {...contentProps}/>}
    {page==='application-file'&&<ApplicationFile/>}
    {page==='director'&&<DirectorView/>}
    {page==='checks'&&<FunderChecks/>}
    {page==='review'&&<ReviewQueue/>}
    {page==='sources'&&<SourceStatus/>}
    {!names[page]&&!EXTRA_PAGES[page]&&<Empty action={<a className="button primary" href="/index.html">العودة إلى اليوم</a>}>لم يتم العثور على الصفحة.</Empty>}
    </React.Fragment>
  </Shell>;
}

function PushControl() {
  const [state,setState]=useState({ready:false,enabled:false,subscribed:false,subscriptionCount:0,message:''}),[busy,setBusy]=useState(false),[messageVisible,setMessageVisible]=useState(false),messageTimer=useRef(null);
  const needsRecipient=state.enabled&&!state.subscribed&&state.subscriptionCount===0;
  const recipientMessage=count=>count===0?'لا يوجد جهاز يستقبل التنبيهات حاليًا؛ فعّلها هنا لتصل تنبيهات الفرص الجديدة ومواعيد الإغلاق.':`تصل التنبيهات حاليًا إلى ${Number(count).toLocaleString('en-US', {numberingSystem:'latn'})} ${count===1?'جهاز':'أجهزة'}؛ فعّلها على هذا الجهاز أيضًا إذا أردت استقبالها هنا.`;
  useEffect(()=>{let active=true;const init=async()=>{if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){const ios=/iPhone|iPad|iPod/.test(navigator.userAgent);if(active)setState({ready:true,enabled:false,subscribed:false,subscriptionCount:0,message:ios?'على iPhone/iPad: أضف المنصة إلى الشاشة الرئيسية وافتحها منها لتفعيل تنبيهات الفرص.':'التنبيهات غير مدعومة في هذا المتصفح.'});return;}try{const config=await api('/api/push/config');if(!active)return;if(!config.enabled){setState({ready:true,enabled:false,subscribed:false,subscriptionCount:config.subscriptionCount||0,message:'تنبيهات الويب غير مهيأة.'});return;}const registration=await navigator.serviceWorker.register('/sw.js');const subscription=await registration.pushManager.getSubscription();let subscriptionCount=config.subscriptionCount||0;if(subscription){const saved=await api('/api/push/subscriptions',{method:'POST',body:JSON.stringify(subscription.toJSON())});subscriptionCount=saved.subscriptionCount??subscriptionCount;}if(active)setState({ready:true,enabled:true,subscribed:!!subscription,subscriptionCount,message:subscription?`التنبيهات مفعلة على هذا الجهاز. إجمالي الأجهزة المسجلة: ${Number(subscriptionCount).toLocaleString('en-US', {numberingSystem:'latn'})}.`:recipientMessage(subscriptionCount)});}catch(error){if(active)setState({ready:true,enabled:false,subscribed:false,subscriptionCount:0,message:error.message||'تعذر تهيئة التنبيهات.'});}};init();return()=>{active=false;};},[]);
  useEffect(()=>()=>window.clearTimeout(messageTimer.current),[]);
  const toggle=async()=>{if(!state.enabled)return;setMessageVisible(true);window.clearTimeout(messageTimer.current);setBusy(true);try{const registration=await navigator.serviceWorker.ready,existing=await registration.pushManager.getSubscription();if(existing){const result=await api('/api/push/subscriptions',{method:'DELETE',body:JSON.stringify({endpoint:existing.endpoint})});await existing.unsubscribe();const subscriptionCount=result.subscriptionCount??Math.max(0,state.subscriptionCount-1);setState(prev=>({...prev,subscribed:false,subscriptionCount,message:subscriptionCount===0?'تم إيقاف التنبيهات على هذا الجهاز؛ لا يوجد جهاز آخر يستقبلها حاليًا.':'تم إيقاف التنبيهات على هذا الجهاز. '+recipientMessage(subscriptionCount)}));return;}if(/iPhone|iPad|iPod/.test(navigator.userAgent)&&!navigator.standalone&&!window.matchMedia('(display-mode: standalone)').matches){setState(prev=>({...prev,message:'على iPhone: أضف المنصة إلى الشاشة الرئيسية ثم افتحها منها لتفعيل التنبيهات.'}));return;}const permission=await Notification.requestPermission();if(permission!=='granted'){setState(prev=>({...prev,message:'لم تسمح المتصفح بالتنبيهات. يمكنك تفعيلها من إعدادات الموقع.'}));return;}const config=await api('/api/push/config');const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeApplicationServerKey(config.publicKey)});const result=await api('/api/push/subscriptions',{method:'POST',body:JSON.stringify(subscription.toJSON())});const subscriptionCount=result.subscriptionCount??state.subscriptionCount+1;setState(prev=>({...prev,subscribed:true,subscriptionCount,message:`تم تفعيل التنبيهات على هذا الجهاز. إجمالي الأجهزة المسجلة: ${Number(subscriptionCount).toLocaleString('en-US', {numberingSystem:'latn'})}. ستصلك الفرص الجديدة وتذكيرات قبل الإغلاق بسبعة أيام ويوم واحد وفي يوم الإغلاق.`}));}catch(error){setState(prev=>({...prev,message:error.message||'تعذر تفعيل التنبيهات.'}));}finally{setBusy(false);messageTimer.current=window.setTimeout(()=>setMessageVisible(false),7000);}};
  return <span className="push-control"><button type="button" className={`button push-alert-button ${state.subscribed?'push-on':''} ${needsRecipient?'push-needed':''}`} onClick={toggle} disabled={!state.ready||!state.enabled||busy} title={state.message||(state.subscribed?'التنبيهات مفعّلة على هذا الجهاز.':'فعّل التنبيهات على هذا الجهاز لتصلك الفرص ومواعيد الإغلاق.')} aria-label={state.subscribed?'إيقاف التنبيهات على هذا الجهاز':needsRecipient?'تفعيل التنبيهات؛ لا يوجد جهاز يستقبلها حاليًا':'تفعيل التنبيهات على هذا الجهاز'}><Icon name="bell" size={15}/>{busy?'…':state.subscribed?'التنبيهات مفعّلة':'تفعيل التنبيهات'}{needsRecipient&&<span className="push-recipient-count">٠ أجهزة</span>}</button>{messageVisible&&state.message&&<span className="push-message" role="status">{state.message}</span>}</span>;
}
function decodeApplicationServerKey(value) { const padded=String(value||'').replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(String(value||'').length/4)*4,'=');return Uint8Array.from(atob(padded),char=>char.charCodeAt(0)); }

// Sign-in when the Qalbi link is on: through the Qalbi admin panel, or the team password where it is set.
function SignIn({auth}) {
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  if(auth?.authenticated){location.replace('/');return null;}
  const submit=async e=>{e.preventDefault();setBusy(true);setError('');try{await api('/api/auth/login',{method:'POST',body:JSON.stringify({password:new FormData(e.currentTarget).get('password')})});location.replace('/');}catch(err){setError(err.message);}finally{setBusy(false);}};
  return <main className="loading-page sign-in-page"><div className="splash-heart"><HeartArt level={0.45} size={120} beat={false}/></div><strong className="splash-name">مرصد قلبي</strong><p>ادخل بحسابك في لوحة إدارة قلبي.</p>
    <a className="button primary sign-in-qalbi" href={auth.loginUrl}>الدخول عبر لوحة قلبي</a>
    {auth.passwordLogin&&<details className="sign-in-password"><summary>الدخول بكلمة مرور الفريق</summary><form onSubmit={submit}><label className="form-field">كلمة المرور<input name="password" type="password" autoComplete="current-password" required/></label>{error&&<p className="form-error" role="alert">{error}</p>}<button type="submit" className="button secondary" disabled={busy}>{busy?'…':'دخول'}</button></form></details>}
  </main>;
}
async function signOut() { try{await api('/api/auth/logout',{method:'POST'});}catch{} location.href='/login.html'; }
function Shell({page,title,children,moreOpen,setMoreOpen,auth}) {
  const signedIn=auth?.open===false&&auth?.authenticated;
  const [search,setSearch]=useState('');
  const [pushTarget,setPushTarget]=useState(null);
  const onSearch=e=>setSearch(e);
  const [searchOpen,setSearchOpen]=useState(false),searchRef=useRef(null);
  useEffect(()=>{if(searchOpen)searchRef.current?.querySelector('input')?.focus();},[searchOpen]);
  useEffect(()=>setSearchOpen(false),[page]);
  useEffect(()=>{const desktop=document.getElementById('desktop-push-slot'),mobile=document.getElementById('mobile-push-slot'),query=window.matchMedia('(max-width: 840px)');const update=()=>setPushTarget(query.matches?mobile:desktop);update();query.addEventListener?.('change',update);return()=>query.removeEventListener?.('change',update);},[]);
  const submitSearch=()=>{if(search.trim())location.href=`/organizations.html?q=${encodeURIComponent(search.trim())}`;};
  // A page the role does not use is left out of the tabs.
  const shown=id=>id==='usage'?Boolean(auth?.open||auth?.usageLog):!(auth?.role==='monitor'&&MANAGER_PAGES.has(id));
  useEffect(()=>{document.body.classList.toggle('is-viewer',auth?.role==='viewer');},[auth?.role]);
  const current=sectionOf(page),tabs=[...current.pages,...openNow(current,page)].filter(shown).map(routeOf).filter(Boolean),moreTabs=current.more.filter(id=>id!==page&&shown(id)).map(routeOf).filter(Boolean);
  // On a phone the tabs are wider than the screen: the open one is centred, and «المزيد» brings its links into view.
  const tabsRef=useRef(null);
  useLayoutEffect(()=>{
    const centre=()=>{const nav=tabsRef.current,tab=nav?.querySelector('a.active');if(!tab)return;const n=nav.getBoundingClientRect(),t=tab.getBoundingClientRect();nav.scrollLeft+=(t.left+t.right-n.left-n.right)/2;};
    centre();document.fonts?.ready.then(centre);
  },[page]);
  const showMoreTabs=event=>{const nav=tabsRef.current;if(!event.currentTarget.open||!nav)return;nav.scrollBy({left:event.currentTarget.getBoundingClientRect().right-nav.getBoundingClientRect().right+14,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};
  return <div className={`app-shell section-${current.id} page-${page}`}>
    <a className="button primary skip-link" href="#page-content">انتقل إلى المحتوى</a>
    <aside className="sidebar">
      <Brand/>
      <p className="workspace-label">إدارة التمويل</p>
      <nav className="side-nav" aria-label="القائمة الرئيسية">
        {SECTIONS.map(section=>{const first=routeOf(section.pages[0]),on=section.id===current.id;return <a key={section.id} href={first[1]} className={`side-section-link${on?' active':''}`} aria-current={on&&page===section.pages[0]?'page':undefined}><Icon name={section.icon} size={19}/><span>{section.label}</span></a>;})}
      </nav>
      {auth?.caseAdminUrl&&<a href={auth.caseAdminUrl} target="_blank" rel="noopener" className="side-section-link case-admin-link"><QIcon name="cases" size={19}/><span>إدارة الحالات</span><small aria-hidden="true">↗</small></a>}
      <div className="sidebar-bottom"><div className="avatar">{signedIn&&auth.name?auth.name.trim().charAt(0):'ق'}</div><div className="account-label"><strong>{signedIn&&auth.name?auth.name:'حساب الفريق'}</strong><small>{signedIn?(auth.via==='qalbi'?`${auth.roleLabel?`${auth.roleLabel} · `:''}عبر لوحة قلبي`:'جمعية قلبي'):'جمعية قلبي'}</small></div>{signedIn&&<button type="button" className="sign-out-link" onClick={signOut}>خروج</button>}</div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumbs"><span>مرصد الفرص</span><span aria-hidden="true">/</span><strong>{title}</strong></div><div className="topbar-tools"><span id="desktop-push-slot" className="push-slot desktop-push-slot"/>{page!=='orgs'&&<SearchBox value={search} onChange={onSearch} onSubmit={submitSearch} placeholder="ابحث عن جهة أو مجال دعم"/>}</div></header>
      <div className="mobile-header"><a href="/index.html" className="mobile-brand"><span className="logo-tile"><img src="/logo.jpg" alt="شعار جمعية رعاية مرضى القلب (قلبي)"/></span><span className="brand-text"><strong>قلبي</strong><small>{title}</small></span></a>{page!=='orgs'&&<button type="button" className="mobile-search-toggle" aria-label={searchOpen?'إغلاق البحث':'البحث عن جهة'} aria-expanded={searchOpen} onClick={()=>setSearchOpen(value=>!value)}><Icon name={searchOpen?'close':'search'} size={20}/></button>}<span id="mobile-push-slot" className="push-slot mobile-push-slot"/>{signedIn&&<button type="button" className="mobile-account" onClick={()=>setMoreOpen(true)} aria-label="الحساب"><span className="avatar">{auth.name?auth.name.trim().charAt(0):'ق'}</span></button>}<div ref={searchRef} className={`mobile-search${searchOpen?' is-open':''}`}><SearchBox value={search} onChange={onSearch} onSubmit={submitSearch} placeholder="ابحث عن جهة أو مجال دعم"/></div></div>
      {(tabs.length>1||moreTabs.length>0)&&<nav className="section-tabs" aria-label={`صفحات ${current.label}`}><div ref={tabsRef} className="section-tabs-row">{tabs.map(([id,href,label,icon])=><a key={id} href={href} className={page===id?'active':''} aria-current={page===id?'page':undefined}><Icon name={icon} size={16}/><span>{tabLabel(id,label)}</span></a>)}{moreTabs.length>0&&<details className="tabs-more" onToggle={showMoreTabs}><summary>المزيد</summary><div className="tabs-more-menu">{moreTabs.map(([id,href,label,icon])=><a key={id} href={href}><Icon name={icon} size={15}/><span>{tabLabel(id,label)}</span></a>)}</div></details>}</div></nav>}
      <div id="page-content" className="page-content" tabIndex={-1}>{children}<SaveToast/><footer className="page-footer"><span lang="en" dir="ltr">Made by <strong>Farq</strong> Technology</span></footer></div>
    </main>
    <nav className="mobile-nav" aria-label="التنقل الرئيسي">
      {SECTIONS.map(section=>{const first=routeOf(section.pages[0]);return <a key={section.id} href={first[1]} className={section.id===current.id?'active':''} aria-current={section.id===current.id?'page':undefined}><Icon name={section.icon} size={20}/><span>{section.label}</span></a>;})}
    </nav>
    {moreOpen&&<><button className="sheet-scrim" aria-label="إغلاق القائمة" onClick={()=>setMoreOpen(false)}></button><section className="more-sheet" aria-label="المزيد من الصفحات"><div className="sheet-handle"/><h2>الحساب</h2>{signedIn&&<div className="sheet-account"><span><strong>{auth.name||'حساب الفريق'}</strong><small>{auth.via==='qalbi'?'عبر لوحة قلبي':'كلمة مرور الفريق'}</small></span><button type="button" className="sign-out-link" onClick={signOut}>خروج</button></div>}{auth?.caseAdminUrl&&<a href={auth.caseAdminUrl} target="_blank" rel="noopener" className="sheet-link case-admin-link"><QIcon name="cases" size={19}/><span>إدارة الحالات في لوحة قلبي</span><small aria-hidden="true">↗</small></a>}</section></>}
    {pushTarget&&createPortal(<PushControl/>,pushTarget)}
  </div>;
}


function TodayDashboard({data,workspace,embedded=false}) {
  const [monitorStatus,setMonitorStatus]=useState(null),[automatic,setAutomatic]=useState([]),[scanBusy,setScanBusy]=useState(false),[scanMessage,setScanMessage]=useState(''),[standing,setStanding]=useState(null);
  useEffect(()=>{let active=true;api('/api/standing').then(value=>{if(active)setStanding(value);}).catch(()=>{});return()=>{active=false;};},[]);
  useEffect(()=>{let active=true;const load=(fresh=false)=>Promise.all([api('/api/monitor/status',{fresh}),api('/api/opportunities',{fresh})]).then(([status,items])=>{if(active){setMonitorStatus(status);setAutomatic(items);}}).catch(()=>{});load();const timer=setInterval(()=>load(true),300000);return()=>{active=false;clearInterval(timer);};},[]);
  const tasks=workspace.tasks||[],manual=workspace.manualOpportunities||[],documents=workspace.documents||[],needs=workspace.needs||[],apps=workspace.applications||{},tracked=workspace.opportunityApplications||{};
  const currentPersistentPaths=data.filter(d=>donorRouteKind(d)!=='grant'&&donorWindowStatus(d)==='مفتوح'),serviceOffers=automatic.filter(isCatalogOffer);
  const isActiveStatus=status=>!['تم التقديم','قيد المراجعة','مقبول','مرفوض','مغلقة','لا يناسبنا'].includes(status||'');
  const manualMatch=item=>item.opportunityUrl?manual.find(record=>canonicalOpportunityUrl(record.opportunityUrl)===canonicalOpportunityUrl(item.opportunityUrl)):null;
  const automaticRecords=automatic.map(item=>{const legacy=manualMatch(item),stored=tracked[item.id],record=stored||(legacy?{...legacy,status:opportunityStatuses.includes(legacy.status)?legacy.status:'يحتاج تحقق'}:null);return {item,legacy,record,window:stored?.windowStatus||(legacy?'يحتاج تحقق':item.windowStatus||'يحتاج تحقق')};});
  const autoUrls=new Set(automatic.map(item=>canonicalOpportunityUrl(item.opportunityUrl)).filter(Boolean));
  const manualOnly=manual.filter(item=>!item.opportunityUrl||!autoUrls.has(canonicalOpportunityUrl(item.opportunityUrl)));
  const autoGrants=automaticRecords.filter(row=>!isCatalogOffer(row.item));
  const needsVerification=autoGrants.filter(({record,window})=>windowStatusLabel(window)==='يحتاج تحقق'&&isActiveStatus(record?.status));
  const activeManual=manualOnly.filter(item=>isActiveStatus(item.status));
  const inPreparation=Object.values(apps).filter(item=>item.status==='قيد التجهيز').length+automaticRecords.filter(row=>row.record?.status==='قيد التجهيز').length+manualOnly.filter(item=>item.status==='قيد التجهيز').length;
  const submittedOrResolved=Object.values(apps).filter(item=>['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(item.status)).length+automaticRecords.filter(row=>['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(row.record?.status)).length+manualOnly.filter(item=>['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(item.status)).length;
  const todayString=today(),pendingTasks=tasks.filter(task=>task.status!=='مكتملة').sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));
  const permitFollowupTask=pendingTasks.find(task=>task.relatedType==='ترخيص'&&task.relatedId==='donation-site-license');
  const overdueTasks=pendingTasks.filter(task=>task.dueDate&&task.dueDate<todayString);
  const dueTodayTasks=pendingTasks.filter(task=>task.dueDate===todayString).length;
  const hasDonorTask=donor=>pendingTasks.some(task=>(task.relatedType==='جهة دعم'&&String(task.relatedId)===String(donor.id))||(task.relatedType==='مصدر رصد'&&String(task.relatedId)===`donor-${donor.id}`));
  const followupCutoff=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+30*86400000);
  const donorFollowups=data.filter(donor=>/^20\d{2}-\d{2}-\d{2}$/.test(donor['المتابعة القادمة']||'')&&donor['المتابعة القادمة']<=followupCutoff&&!hasDonorTask(donor));
  const sourceIssues=(monitorStatus?.sources||[]).filter(source=>source.error||source.manualOnly);
  const unassignedSourceIssues=sourceIssues.filter(source=>!hasOpenMonitorSourceTask(tasks,source.id)).length;
  const manualSources=(monitorStatus?.sources||[]).filter(source=>source.manualOnly);
  const reviewedManualSources=manualSources.filter(source=>source.review).length;
  const reviewWeekEnd=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+7*86400000);
  const manualTasksDueSoon=tasks.filter(task=>task.status!=='مكتملة'&&task.dueDate&&task.dueDate>=todayString&&task.dueDate<=reviewWeekEnd&&manualSources.some(source=>hasOpenMonitorSourceTask([task],source.id))).length;
  const manualReviewsUnscheduled=manualSources.filter(source=>!/^20\d{2}-\d{2}-\d{2}$/.test(source.review?.nextReviewDate||'')).length;
  const manualReviewsOverdue=manualSources.filter(source=>/^20\d{2}-\d{2}-\d{2}$/.test(source.review?.nextReviewDate||'')&&source.review.nextReviewDate<todayString).length;
  const manualReviewsDueSoon=manualSources.filter(source=>/^20\d{2}-\d{2}-\d{2}$/.test(source.review?.nextReviewDate||'')&&source.review.nextReviewDate>=todayString&&source.review.nextReviewDate<=reviewWeekEnd).length;
  const hasOpportunityTask=(type,id)=>pendingTasks.some(task=>task.relatedType===type&&task.relatedId===id);
  const actionItems=[
    ...needsVerification.filter(({item,legacy})=>!hasOpportunityTask('فرصة مرصودة',item.id)&&!(legacy&&hasOpportunityTask('فرصة',legacy.id))).map(({item,legacy})=>({id:`auto-${item.id}`,title:item.title,detail:item.sourceName||'فرصة مرصودة',due:legacy?.nextFollowup||item.deadline,kind:'فرصة بلا موعد معلن',href:`/opportunities.html#auto-${item.id}`,priority:(item.fitPriority??9)<=2?1:3})),
    ...activeManual.filter(item=>(['مرصودة','يحتاج تحقق'].includes(item.status)||item.windowStatus==='يحتاج تحقق')&&!hasOpportunityTask('فرصة',item.id)).map(item=>({id:`manual-${item.id}`,title:item.title,detail:item.sourceName||'فرصة أضافها الفريق',due:item.nextFollowup||item.deadline,kind:'راجع الفرصة',href:`/opportunities.html#manual-${item.id}`,priority:1})),
    ...donorFollowups.map(donor=>({id:`donor-followup-${donor.id}`,title:donor['الجهة'],detail:[donor['المسؤول']||'المسؤول غير محدد',donor['الخطوة التالية']||'راجع حالة الجهة'].filter(Boolean).join(' · '),due:donor['المتابعة القادمة'],kind:'متابعة جهة',href:`/organization.html?id=${donor.id}`,priority:donor['المتابعة القادمة']<todayString?0:2})),
    ...pendingTasks.slice(0,12).map(task=>({id:`task-${task.id}`,title:task.title,detail:task.owner?`المسؤول: ${task.owner}`:'',due:task.dueDate,kind:task.dueDate&&task.dueDate<todayString?'مهمة متأخرة':task.dueDate&&task.dueDate<=reviewWeekEnd?'هذا الأسبوع':'مهمة متابعة',href:task.relatedType==='مصدر رصد'?`/opportunities.html?source=${encodeURIComponent(task.relatedId)}#monitor-sources`:task.relatedType==='وثائق جاهزية'?'/requirements.html#qalbi-readiness':task.relatedType==='جهة دعم'?`/organization.html?id=${encodeURIComponent(task.relatedId)}`:`/tasks.html#task-${encodeURIComponent(task.id)}`,priority:task.dueDate&&task.dueDate<todayString?0:task.dueDate&&task.dueDate<=reviewWeekEnd?1:2})),
    ...data.filter(donor=>donor['الأولوية']==='أ'&&['غير معروف','غير مسجلين'].includes(donor['حالة التسجيل لدى الجهة']||'')&&!hasDonorTask(donor)).map(donor=>({id:`donor-register-${donor.id}`,title:`التسجيل لدى ${donor['الجهة']}`,detail:donor['الخطوة التالية']||'سجّل الجمعية في بوابة الجهة قبل فتح الفترة',due:'',kind:'تسجيل مسبق',href:`/organization.html?id=${donor.id}`,priority:1})),
  ].sort((a,b)=>a.priority-b.priority||(a.due||'9999').localeCompare(b.due||'9999')).slice(0,7);
  const opportunityDeadlines=[
    ...autoGrants.filter(({item})=>/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')&&item.deadline>=todayString&&item.deadline<=followupCutoff&&effectiveWindowStatus(item)!=='مغلق').map(({item,legacy})=>({id:`auto-${item.id}`,title:item.title,kind:'إغلاق التقديم',date:item.deadline,href:`/opportunities.html#auto-${item.id}`,relatedType:legacy?'فرصة':'فرصة مرصودة',relatedId:legacy?.id||item.id})),
    ...activeManual.filter(item=>/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')&&item.deadline>=todayString&&item.deadline<=followupCutoff&&effectiveWindowStatus(item)!=='مغلق').map(item=>({id:`manual-${item.id}`,title:item.title,kind:'إغلاق التقديم',date:item.deadline,href:`/opportunities.html#manual-${item.id}`,relatedType:'فرصة',relatedId:item.id})),
  ].sort((a,b)=>a.date.localeCompare(b.date));
  const teamDates=[
    ...donorFollowups.filter(donor=>donor['المتابعة القادمة']>=todayString).map(donor=>({id:`donor-followup-${donor.id}`,title:`متابعة ${donor['الجهة']}`,kind:'متابعة جهة',date:donor['المتابعة القادمة'],href:`/organization.html?id=${donor.id}`})),
    ...pendingTasks.filter(task=>task.dueDate&&task.dueDate>=todayString&&task.dueDate<=followupCutoff).map(task=>({id:`task-${task.id}`,title:task.title,kind:'مهمة فريق',date:task.dueDate,href:`/tasks.html#task-${encodeURIComponent(task.id)}`,relatedType:task.relatedType,relatedId:task.relatedId})),
  ].filter(item=>!opportunityDeadlines.some(deadline=>deadline.relatedType===item.relatedType&&String(deadline.relatedId)===String(item.relatedId)&&deadline.date===item.date)).sort((a,b)=>a.date.localeCompare(b.date));
  const upcomingAll=[...opportunityDeadlines.slice(0,2),...teamDates.slice(0,4)].sort((a,b)=>a.date.localeCompare(b.date));
  const readinessCount=qalbiDocumentTypes.filter(type=>documents.some(doc=>documentCategoryOf(doc)===type&&isCurrentReadyDocument(doc))).length;
  const permitSources=(monitorStatus?.sources||[]).filter(source=>source.kind==='donation-license'),mainPermit=permitSources.find(source=>source.id==='qalbi-permit-main'),storePermit=permitSources.find(source=>source.id==='qalbi-permit-store'),permitDocuments=latestDocumentByCategory(documents),currentPermitDoc=doc=>Boolean(doc?.status==='جاهز'&&doc.url&&/^20\d{2}-\d{2}-\d{2}$/.test(doc.expiresAt||'')&&doc.expiresAt>=todayString),donationPermitsReady=currentPermitDoc(permitDocuments['تصريح التبرعات الإلكتروني'])&&currentPermitDoc(permitDocuments['تصريح التبرعات الإلكتروني للمتجر'])&&permitDocuments['تصريح التبرعات الإلكتروني']?.donationReportsStatus==='محدثة';
  const permitCheckLoaded=permitSources.length===2,permitNeedsNotice=permitCheckLoaded&&!donationPermitsReady;
  const grantDataGaps=data.filter(donor=>donorRouteKind(donor)==='grant'&&donorWindowStatus(donor)!=='مغلق').map(donor=>({donor,gaps:[
    ...(donorWindowStatus(donor)==='يحتاج تحقق'?['حالة النافذة غير مسجلة']:[]),
    ...(!donor['رابط التقديم']?['رابط التقديم غير مسجل']:[]),
    ...(!donor['قناة التقديم']?['آلية التقديم غير محددة']:[]),
    ...(!donor['المسؤول']?['المسؤول غير معين']:[]),
  ]})).filter(item=>item.gaps.length).sort((a,b)=>b.gaps.length-a.gaps.length||(a.donor['المتابعة القادمة']||'9999').localeCompare(b.donor['المتابعة القادمة']||'9999'));
  const projectNeeds=needs.filter(need=>!isQalbiStoreProject(need)&&!isQalbiCase(need)),projectReady=projectNeeds.filter(need=>projectBriefScore(need)===projectBriefFields.length&&hasRequiredAmountEvidence(need)&&hasAvailableAmountEvidence(need)).length;
  const failedSources=(monitorStatus?.sources||[]).filter(source=>source.error&&!source.manualOnly).length,manualReviewSourceCount=(monitorStatus?.sources||[]).filter(source=>source.manualOnly).length;
  const todayNotificationCount=Number(permitNeedsNotice)+Number(serviceOffers.length>0)+Number(failedSources>0||unassignedSourceIssues>0||manualSources.length>0);
  const permitNeedsAttention=mainPermit?.permitStatus==='منتهٍ'||storePermit?.permitStatus==='منتهٍ'||mainPermit?.permitReportsStatus==='متأخرة';
  const permitCompactSummary=[
    `qalbi.sa: ${mainPermit?.permitStatus||'الحالة غير محسومة'}${mainPermit?.permitExpiryDate?` · ينتهي ${formatDate(mainPermit.permitExpiryDate)}`:''}`,
    `المتجر: ${storePermit?.permitStatus||'الحالة غير محسومة'}${storePermit?.permitExpiryDate?` · ينتهي ${formatDate(storePermit.permitExpiryDate)}`:''}`,
    `التقارير: ${mainPermit?.permitReportsStatus||'غير محسومة'}`
  ].join(' · ');
  const actionTitles=new Set(actionItems.map(item=>item.title)),upcoming=upcomingAll.filter(item=>!actionTitles.has(item.title));
  const duePartners=(workspace.partners||[]).filter(item=>item.nextFollowup&&item.nextFollowup<=todayString);
  const refresh=async()=>{setScanBusy(true);setScanMessage('');try{await api('/api/monitor/refresh',{method:'POST'});setMonitorStatus(value=>({...value,running:true,scanScope:'all'}));setScanMessage('بدأ فحص المصادر. ستظهر النتيجة عند اكتماله.');}catch(error){setScanMessage(error.message);}finally{setScanBusy(false);}};
  return <>
    {!embedded&&<>
    <PageTitle title="اليوم" description="الإجراءات التي تحتاج متابعة من فريق قلبي." action={<LinkButton href="/opportunities.html" variant="primary">الفرص <Icon name="arrow" size={16}/></LinkButton>}/>
    {(()=>{const done=tasks.filter(t=>t.status==='مكتملة').length,ratio=tasks.length?done/tasks.length:0,pct=tasks.length?Math.max(done?1:0,Math.floor(ratio*100)):0;return <PulseHero eyebrow="نبض المرصد" value={(data?.length||0).toLocaleString('en-US')} unit="جهة داعمة يرصدها فريق قلبي" line={`${countLabel(pendingTasks.length,'مهمة مفتوحة')} للفريق`} caption={tasks.length?`امتلأ القلب ${pct}% من مهام الفريق المكتملة`:'يمتلئ القلب كلما أنجز الفريق مهامه'} level={ratio}/>;})()}
    {standing&&<StandingBoard title="أين تقف الجهات اليوم" subtitle="كل جهة في خانة واحدة" buckets={STANDING_KEYS.map(key=>({key,tone:STANDING_TONES[key],count:standing.counts[key],label:standing.labels[key],note:standing.next[key],href:`/organizations.html?standing=${key}`,title:`${standing.labels[key]}: عرض الجهات`}))} note="من الموقع الرسمي لكل جهة (دراسة المواقع) أو من تحقق الفريق، ويظهر المصدر والتاريخ في بطاقة الجهة."/>}
    <section className="q-figures today-figures today-work" aria-label="ملخص العمل اليوم"><FigureLink value={inPreparation} label="قيد التجهيز" note={`أُرسلت أو حُسمت: ${submittedOrResolved}`} title="طلبات قيد التجهيز" href="/applications.html"/><FigureLink value={dueTodayTasks} label="تستحق اليوم" note={overdueTasks.length?`متأخرة: ${overdueTasks.length}`:'لا متأخرة'} title="مهام تستحق اليوم: فتح المهام" href="/tasks.html"/></section>
    </>}
    {todayNotificationCount>0&&<Card className="today-notification-card" title="إشعارات المتابعة" description="ملخص الحالات التي قد تحتاج إجراءً من الفريق." action={<Tag tone="muted">{todayNotificationCount.toLocaleString('en-US', {numberingSystem:'latn'})} عناصر</Tag>}><div className="today-notification-list">
      {permitNeedsNotice&&<article className="today-notification-row"><span className={`today-notification-icon${permitNeedsAttention?' is-attention':''}`}><Icon name="document" size={18}/></span><div className="today-notification-copy"><strong>تصاريح التبرعات وتقاريرها</strong><small>{permitCompactSummary}</small><details className="today-notification-details"><summary>تفاصيل وإجراءات</summary><div><p>راجع السجل الرسمي، ثم حدّث وثائق التصريحين وحالة التقارير في ملف الجاهزية.</p><div className="today-notification-links"><a href="https://es.ncnp.gov.sa/clds/17835" target="_blank" rel="noopener noreferrer">سجل qalbi.sa <Icon name="external" size={12}/></a><a href="https://es.ncnp.gov.sa/v5/nonprofits/view_license/15779" target="_blank" rel="noopener noreferrer">سجل qalbi-store.sa <Icon name="external" size={12}/></a><a href="https://es.ncnp.gov.sa/search_license/all" target="_blank" rel="noopener noreferrer">البحث عن تصريح أحدث <Icon name="external" size={12}/></a>{permitFollowupTask&&<a href={`/tasks.html#task-${encodeURIComponent(permitFollowupTask.id)}`}>مهمة متابعة التصاريح · {deadlineMessage(permitFollowupTask.dueDate)} <Icon name="arrow" size={12}/></a>}</div></div></details></div><a className="today-notification-action" href="/requirements.html#qalbi-readiness">ملف التصاريح <Icon name="arrow" size={13}/></a></article>}
      {serviceOffers.length>0&&<article className="today-notification-row"><span className="today-notification-icon"><Icon name="building" size={18}/></span><div className="today-notification-copy"><strong>خدمات موجهة للجمعيات</strong><small>{serviceOffers.length.toLocaleString('en-US', {numberingSystem:'latn'})} خدمة أو ميزة في الدليل؛ تحقق من التوفر والشروط مع مقدم الخدمة.</small></div><a className="today-notification-action" href="/opportunities.html?kind=services">استعراض الخدمات <Icon name="arrow" size={13}/></a></article>}
      {(failedSources>0||unassignedSourceIssues>0||manualSources.length>0)&&<article className="today-notification-row"><span className={`today-notification-icon${failedSources||unassignedSourceIssues?' is-attention':''}`}><Icon name="radar" size={18}/></span><div className="today-notification-copy"><strong>حالة مصادر الرصد</strong><small>{failedSources?`${failedSources} تعذّر فحصها آليًا · `:''}{manualSources.length?`${manualSources.length} للمراجعة اليدوية · ${manualReviewsOverdue} متأخرة`:'لا توجد مصادر يدوية'}{unassignedSourceIssues?` · ${unassignedSourceIssues} بلا مهمة متابعة`:''}</small><details className="today-notification-details"><summary>ملخص المراجعات</summary><p>مراجعات مسجلة: {reviewedManualSources} من {manualSources.length} · خلال ٧ أيام: {manualReviewsDueSoon} · بلا موعد: {manualReviewsUnscheduled} · مهام قريبة: {manualTasksDueSoon}.</p></details></div><a className="today-notification-action" href="/opportunities.html#monitor-sources">المصادر والمراجعات <Icon name="arrow" size={13}/></a></article>}
    </div></Card>}
    {currentPersistentPaths.length>0&&<Card title={`مسارات متاحة الآن · ${currentPersistentPaths.length}`} description="قنوات دعم مستمرة خارج نوافذ المنح؛ الشراكة ليست منحة، والتمويل المسترد يتطلب تقييم السداد."><div className="pathway-list">{currentPersistentPaths.map(d=><PathwayCard d={d} key={d.id}/>)}</div></Card>}
    <div className="today-grid">
      <Card title="إجراءات تحتاج انتباهك" description="أهم إجراءات هذا الأسبوع: المتأخر أولًا، ثم ما يستحق خلال 7 أيام والتسجيل المسبق والفرص الأقرب لعمل قلبي." action={<LinkButton href="/tasks.html">كل المهام</LinkButton>}>
        {actionItems.length?<ShowMore className="today-action-list" items={actionItems} limit={3}>{item=><article className="today-action-row" key={item.id}><div className="today-action-copy"><span className="eyebrow">{item.kind}</span><strong>{item.title}</strong><small>{[item.detail,item.due?formatDate(item.due):''].filter(Boolean).join(' · ')}</small></div><a className="button q-go" href={item.href} aria-label={`فتح السجل: ${item.title}`}><span>فتح السجل</span><Icon name="arrow" size={15}/></a></article>}</ShowMore>:<Empty title="لا توجد إجراءات مفتوحة" action={<LinkButton href="/opportunities.html?add=manual">تسجيل فرصة</LinkButton>}>أضف فرصة واردة أو افحص المصادر لمراجعة الجديد.</Empty>}
      </Card>
      <div className="today-side">
        {upcoming.length>0&&<Card title="أقرب المواعيد" description="مواعيد الشهر القادم التي ليست في قائمة الإجراءات أعلاه.">
          <ShowMore className="today-deadlines" items={upcoming} limit={3}>{item=><a className="today-deadline" key={item.id} href={item.href}><time dateTime={item.date}>{formatDate(item.date)}</time><span><small>{item.kind}</small><strong>{item.title}</strong></span><Icon name="arrow" size={14}/></a>}</ShowMore>
        </Card>}
        <Card title="جاهزية قلبي" description="وثائق الجمعية ومشاريعها التي يمكن تجهيزها للطلبات.">
          <div className="today-readiness"><div><strong>{readinessCount} من {qalbiDocumentTypes.length}</strong><small>وثائق جاهزة وسارية</small></div><div><strong>{projectNeeds.length?`${projectReady} من ${projectNeeds.length}`:'لا يوجد بعد'}</strong><small>{projectNeeds.length?'ملفات مشروع وميزانية مكتملة مبدئيًا':'لا يوجد ملف مشروع مالي'}</small></div></div>
          <div className="today-readiness-links"><a href="/requirements.html#qalbi-readiness">الوثائق <Icon name="arrow" size={13}/></a><a href="/needs.html">مشاريع قلبي <Icon name="arrow" size={13}/></a></div>
        </Card>
        {grantDataGaps.length>0&&<Card title={`استكمال بيانات المنح · ${grantDataGaps.length}`} description="افتح ملف الجهة لتأكيد نافذة التقديم أو إضافة الرابط والمسؤول." action={<LinkButton href="/organizations.html">كل الجهات</LinkButton>}><ShowMore className="compact-list" items={grantDataGaps.slice(0,5)} limit={3}>{({donor,gaps})=><a className="compact-row" href={`/organization.html?id=${donor.id}`} key={donor.id}><span className="status-dot late"/><div><strong>{donor['الجهة']}</strong><small>{gaps.slice(0,2).join(' · ')}{gaps.length>2?` · و${gaps.length-2} أخرى`:''}</small></div><Tag tone="amber">{gaps.length} نواقص</Tag></a>}</ShowMore>{grantDataGaps.length>5&&<small className="form-hint">أعلى ٥ سجلات؛ البقية في صفحة الجهات.</small>}</Card>}
      </div>
    </div>
    {duePartners.length>0&&<Card title="متابعات الشركاء" description="التواصل المسجل الذي يحين موعده اليوم أو تأخر."><div className="compact-list">{duePartners.slice(0,4).map(item=><a className="compact-row" href="/partners.html" key={item.id}><span className="status-dot late"/><div><strong>{item.name}</strong><small>{[item.contactName,formatDate(item.nextFollowup)].filter(Boolean).join(' · ')}</small></div><Icon name="arrow" size={14}/></a>)}</div>{!workspace.partners.some(item=>item.nextFollowup&&item.nextFollowup<=todayString)&&<p className="q-muted q-card-line">لا توجد متابعة شريك مستحقة اليوم.</p>}</Card>}
  </>;
}

// ---- Funders page: the team's funders and the uploaded funder directory («دليل الجهات المانحة»).
const TIER_TEXT={health:'كل دورة',weekly:'أسبوعيًا',normal:'الدورة العادية'};
function useDirectory(){
  const [dir,setDir]=useState(null),[error,setError]=useState('');
  const reload=useCallback(async()=>{try{const next=await api('/api/directory');setDir(next);setError('');return next;}catch(e){setError(e.message);return null;}},[]);
  useEffect(()=>{reload();},[reload]);
  return [dir,reload,error];
}
/** Numbers in a directory phone cell that can be dialled; fax numbers are left as text. */
function dialableNumbers(value){
  const out=[];
  for(const part of String(value||'').split(/\s*[؛;،,]\s*|\s+(?=فاكس)/)){
    if(/فاكس|fax/i.test(part))continue;
    for(const token of latinDigits(part).match(/\+?[\d()][\d\s()\/-]{5,}\d/g)||[]){const digits=token.replace(/[^\d+]/g,''),count=digits.replace(/\D/g,'').length;if(count>=7&&count<=14)out.push(digits);}
  }
  return [...new Set(out)];
}
const emailsIn=value=>[...new Set(String(value||'').replace(/[​-‏]/g,'').match(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi)||[])];
const socialLinks=value=>[...new Set((String(value||'').match(/(?:https?:\/\/|www\.)[^\s،,;؛()<>"']+|(?<![@\w.])(?:facebook|twitter|x|instagram|linkedin|youtube|snapchat|tiktok)\.com\/[^\s،,;؛()<>"']+/gi)||[]).map(item=>/^https?:/i.test(item)?item:`https://${item}`))];
function monitorChip(m){
  if(!m)return null;
  if(m.status==='monitored'){
    const when=m.lastResult==='success'&&m.lastSuccessAt?`آخر فحص ${formatDate(m.lastSuccessAt)}`:m.lastResult==='never-checked'||!m.lastAttemptAt?'لم يُفحص بعد':m.lastResult==='blocked-by-robots'?'الموقع يمنع الفحص الآلي':m.lastResult==='page-blocked'?'الصفحة محجوبة أو فارغة':'تعذر آخر فحص';
    const tone=['error','blocked-by-robots','page-blocked'].includes(m.lastResult)?'warn':'teal';
    return <Chip tone={tone} qicon="follow" title={`رصد آلي (${TIER_TEXT[m.tier]||TIER_TEXT.normal})${m.sharedWith?` ضمن «${m.sharedWith}»`:''}${m.lastError?` · ${m.lastError}`:''}`}>رصد {TIER_TEXT[m.tier]||''} · {when}</Chip>;
  }
  if(m.status==='needs-fix')return <Chip tone="warn" title="رابط الموقع في الدليل لا يُقرأ بلا لبس؛ صححه من «تحديث بيانات الجهة»">رابط يحتاج تصحيحًا</Chip>;
  if(m.status==='social-only')return <Chip tone="muted" title="لها حساب تواصل فقط؛ حسابات التواصل لا تُفحص آليًا">حساب تواصل فقط · لا يُفحص</Chip>;
  if(m.status==='manual')return <Chip tone="muted">مراجعة يدوية</Chip>;
  if(m.status==='no-site')return <Chip tone="muted">بلا موقع · لا يُرصد</Chip>;
  return <Chip tone="muted">لم يُجدول للرصد بعد</Chip>;
}
const uniqueText=values=>[...new Set(values.map(v=>String(v??'').trim()).filter(Boolean))];
const siteLabel=url=>String(url||'').replace(/^https?:\/\/(www\.)?/,'').replace(/\?.*$/,'').replace(/\/$/,'');
/** Inline text links (a sentence of links needs no 44px pills; WCAG's inline exception). */
const InlineLinks=({items})=><span className="dir-inline-links">{items.map((x,i)=><React.Fragment key={x.href}>{i>0&&'، '}<a href={x.href} target={x.ext?'_blank':undefined} rel={x.ext?'noopener noreferrer':undefined} dir="ltr" aria-label={x.aria}>{x.text}</a></React.Fragment>)}</span>;
/** A text clamped to a few lines; «المزيد» appears only when the text overflows (details on demand). */
function ClampText({children,lines=2,className=''}){
  const ref=useRef(null),[open,setOpen]=useState(false),[over,setOver]=useState(false);
  useEffect(()=>{
    const el=ref.current;if(!el||open)return;
    const check=()=>setOver(el.scrollHeight>el.clientHeight+2);check();
    const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(check):null;ro?.observe(el);return()=>ro?.disconnect();
  },[open,children]);
  return <div className={`q-clamp-wrap ${className}`}><p ref={ref} className={`q-clamp${open?' is-open':''}`} style={open?undefined:{WebkitLineClamp:lines}}>{children}</p>{(over||open)&&<button type="button" className="q-clamp-more" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'أقل':'المزيد'}</button>}</div>;
}
/** A closed-by-default section of the expanded funder card (the kit's disclosure), with an optional count. */
function DirSec({title,count,children}){return <details className="q-disclosure dir-sec"><summary><span>{title}{count>0&&<span className="q-count" aria-label={`(${formatNumber(count)})`}>{formatNumber(count)}</span>}</span></summary><div className="dir-sec-body">{children}</div></details>;}
/** Label over value rows; rows without a value are left out. */
const DirFacts=({rows})=>{const shown=rows.filter(r=>r&&r[1]);return shown.length?<dl className="dir-facts">{shown.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>:null;};
/**
 * «من الدليل»: one block for all of a funder's directory rows. Rows merged for one funder (spelling variants, other
 * cities) are folded together: each field lists its distinct values once, and the other spellings sit in one line.
 */
function DirectoryFacts({records,dir,verifiedText,skip=[]}){
  const all=key=>uniqueText(records.map(r=>r.fields?.[key]));
  const names=all('اسم الجهة'),places=uniqueText(records.map(r=>{const f=r.fields||{};return [f['المدينة'],f['المنطقة']&&f['المنطقة']!==f['المدينة']?f['المنطقة']:''].filter(Boolean).join('، ');}));
  const join=key=>skip.includes(key)?'':all(key).join(' · ');
  const phones=all('الهاتف'),emailsRaw=all('البريد الإلكتروني'),socialRaw=all('حساب التواصل');
  const numbers=[...new Set(phones.flatMap(dialableNumbers))].filter((n,_,all)=>!all.includes(`0${n}`)),emails=[...new Map(emailsRaw.flatMap(emailsIn).map(e=>[e.toLowerCase(),e])).values()],social=[...new Set(socialRaw.flatMap(socialLinks))];
  const sites=records.map(r=>r.website).filter(w=>w?.raw);
  const okSites=[...new Set(sites.filter(w=>w.url&&w.status!=='needs-fix').map(w=>w.url))],oddSites=[...new Map(sites.filter(w=>w.status!=='ok').map(w=>[`${w.raw}|${w.note||''}`,w])).values()];
  const sources=uniqueText(records.map(r=>r.originalSource)),firstImport=records.map(r=>r.firstImportedAt).filter(Boolean).sort()[0];
  const links=records.filter(r=>r.link==='matched-name'||r.link==='matched-site');
  return <>
    <DirFacts rows={[
      ['الاسم في الدليل',names[0]],
      names.length>1&&['وردت أيضًا باسم',names.slice(1).join('، ')],
      ['المدينة',places.join(' · ')],
      ['النوع',join('النوع')],
      ['الهاتف',phones.length>0&&<>{phones.join(' · ')}{numbers.length>0&&<span className="dir-sub">اتصال: <InlineLinks items={numbers.map(n=>({href:`tel:${n}`,text:n,aria:`اتصال بالرقم ${n}`}))}/></span>}</>],
      ['البريد',emailsRaw.length>0&&<>{emails.length>0&&<InlineLinks items={emails.map(e=>({href:`mailto:${e}`,text:e}))}/>}{(!emails.length||emails.join(' ; ')!==emailsRaw.join(' ; '))&&<span className="dir-sub">كما ورد: {emailsRaw.join(' · ')}</span>}</>],
      ['الموقع',sites.length>0&&<>{okSites.length>0&&<InlineLinks items={okSites.map(u=>({href:u,text:siteLabel(u),ext:true}))}/>}{oddSites.map((w,i)=><span key={i} className="dir-sub">كما ورد: <bdi dir="ltr">{w.raw}</bdi>{w.note&&` — ${w.note}`}</span>)}</>],
      ['حساب التواصل',socialRaw.length>0&&(social.length?<InlineLinks items={social.map(u=>({href:u,text:siteLabel(u),ext:true}))}/>:socialRaw.join(' · '))],
      ['العنوان',join('العنوان')],
      ['مجالات الدعم',join('مجالات الدعم')],
      ['تدعم الجمعيات',join('تدعم الجمعيات؟')],
      ['قيد النطاق الجغرافي',join('قيد النطاق الجغرافي')],
      ['منطقة تقريبية من مفتاح الهاتف',join('منطقة تقريبية من مفتاح الهاتف')],
      ['الحالة',verifiedText||records[0]?.status],
    ]}/>
    <p className="dir-prov">المصدر: {dir?.provenance||records[0]?.provenance}{sources.length>0&&<> — كما ورد: «{sources.join('»، «')}»</>}{records.length>1?` · ${formatNumber(records.length)} صفوف في الدليل لهذه الجهة`:''}{links.length>0?` · أُلحق بجهة مسجلة سابقًا (مطابقة ${links.some(r=>r.link==='matched-site')?'بالموقع':'بالاسم'})؛ بيانات الجهة المسجلة لم تتغير`:''}{firstImport&&` · استُورد ${formatDate(firstImport)}`}</p>
  </>;
}
const STUDY_YES={yes:'نعم',no:'لا',unclear:'غير واضح'};
const STUDY_CHANNEL={portal:'بوابة إلكترونية',email:'البريد الإلكتروني',form:'نموذج',letter:'خطاب',['invitation-only']:'بدعوة فقط',closed:'مغلق'};
const STUDY_SITE={ok:'الموقع يعمل',unreachable:'تعذر الوصول إلى الموقع',parked:'نطاق متوقف (parked)',['redirected-to-other']:'يحوّل إلى جهة أخرى',['not-official']:'ليس الموقع الرسمي',['no-relevant-content']:'لا محتوى عن الدعم'};
const STUDY_CONF={high:'عالية',medium:'متوسطة',low:'منخفضة'};
const stated=v=>{const t=String(v??'').trim();return t&&t!=='غير معلن'?t:'';};
function studyChips(st){
  if(!st)return null;
  const title=st.confirmation?.text||'';
  return <>
    {st.health==='yes'&&<Chip tone="teal" qicon="clinic" title={`${title}${stated(st.healthEvidence)?` · «${st.healthEvidence}»`:''}`}>يدعم الصحة</Chip>}
    {st.treatment==='yes'&&<Chip tone="teal" qicon="heart" title={`${title}${stated(st.treatmentEvidence)?` · «${st.treatmentEvidence}»`:''}`}>يدعم العلاج</Chip>}
  </>;
}
function StudyList({items}){return items?.length?<ul className="clean-list dir-study-list">{items.map((x,i)=><li key={i}>{x}</li>)}</ul>:<span>غير معلن</span>;}
/** «من الموقع الرسمي»: the study's facts that the card does not already show, quotes, and where they came from. */
function StudyFacts({st}){
  const c=st.contacts||{},yes=(v,quote)=>v&&<>{STUDY_YES[v]||v}{stated(quote)&&<span className="dir-sub">«{String(quote).replace(/^«|»$/g,'')}»</span>}</>;
  const numbers=dialableNumbers(c.phone),emails=emailsIn(c.email);
  return <>
    <p className="dir-prov">{st.confirmation?.text}. منقول من صفحات الجهة كما ورد؛ الروابط في «المصادر».</p>
    <DirFacts rows={[
      st.siteStatus&&st.siteStatus!=='ok'&&['حالة الموقع',STUDY_SITE[st.siteStatus]||st.siteStatusRaw],
      ['الموقع الرسمي',st.officialSite&&<InlineLinks items={[{href:st.officialSite,text:siteLabel(st.officialSite),ext:true}]}/>],
      ['الاسم في الموقع',stated(st.officialName)&&`${st.officialName}${stated(st.entityType)?` · ${st.entityType}`:''}`],
      ['دعم الصحة',yes(st.health,st.healthEvidence)],
      ['دعم العلاج',yes(st.treatment,st.treatmentEvidence)],
      ['تدعم الجمعيات',STUDY_YES[st.supportsCharities]],
      ['حجم المنحة',stated(st.grantSize)],
      ['تواصل رسمي',(numbers.length||emails.length||c.contactPage||stated(c.phone))&&<><InlineLinks items={[...emails.map(e=>({href:`mailto:${e}`,text:e})),...numbers.map(n=>({href:`tel:${n}`,text:n,aria:`اتصال بالرقم ${n}`})),...(c.contactPage?[{href:c.contactPage,text:'صفحة التواصل',ext:true}]:[])]}/>{stated(c.phone)&&!numbers.length&&<span className="dir-sub">{c.phone}</span>}</>],
      ['أحدث خبر مؤرخ',stated(st.latestDatedItem)],
      ['الملاءمة لقلبي (حسب الدراسة)',stated(st.fit)],
      ['صفحة الرصد',st.monitorUrl&&<InlineLinks items={[{href:st.monitorUrl,text:siteLabel(st.monitorUrl),ext:true}]}/>],
      ['ثقة الدراسة',STUDY_CONF[st.confidence]],
    ]}/>
    {st.evidence?.length>0&&<details className="q-disclosure dir-sub-sec"><summary>اقتباسات من الموقع ({formatNumber(st.evidence.length)})</summary><StudyList items={st.evidence.map(x=>`«${String(x).replace(/^«|»$/g,'')}»`)}/></details>}
  </>;
}
function FunderTracking({d,info,workspace,onSaved}){
  const rec=workspace?.applications?.[String(d.id)]||{};
  const [busy,setBusy]=useState(''),[message,setMessage]=useState(null);
  const run=async(key,fn,ok)=>{setBusy(key);setMessage(null);try{await fn();await onSaved();setMessage({tone:'green',text:ok});}catch(e){setMessage({tone:'red',text:e.message});}finally{setBusy('');}};
  const verify=e=>{e.preventDefault();const by=new FormData(e.currentTarget).get('by');run('verify',()=>api(`/api/donors/${d.id}/verify`,{method:'POST',body:JSON.stringify({by})}),'سُجّل تحقق الفريق.');};
  const status=e=>{e.preventDefault();const value=new FormData(e.currentTarget).get('status');run('status',()=>api(`/api/applications/${d.id}`,{method:'PUT',body:JSON.stringify({status:value,date:rec.date||'',owner:rec.owner||'',reference:rec.reference||''})}),'حُفظت حالة المتابعة.');};
  return <div className="dir-track">
    <form className="dir-inline" onSubmit={verify}><label>تحقق الفريق<input name="by" required placeholder="اسمك" autoComplete="name"/></label><Button type="submit" disabled={busy==='verify'}>{busy==='verify'?'جارٍ الحفظ…':'تحققت من بيانات الجهة'}</Button></form>
    <form className="dir-inline" onSubmit={status}><label>حالة المتابعة<select name="status" defaultValue={rec.status||d['حالة التقديم']||'غير موثق في ملف المتابعة'}>{applicationStatuses.map(x=><option key={x} value={x}>{stageText(x)}</option>)}</select></label><Button type="submit" disabled={busy==='status'}>حفظ الحالة</Button></form>
    <FitDecision id={d.id} fit={info?.fit} onSaved={onSaved}/>
    <p className="dir-prov">الملاءمة لقلبي: «{d['ملاءمة قلبي']||'غير مسجلة'}» — تُغيَّر من <a href={`/organization.html?id=${d.id}`}>ملف الجهة</a> (تحديث بيانات الجهة).</p>
    {message&&<p className={message.tone==='red'?'form-error':'save-message'} role={message.tone==='red'?'alert':'status'}>{message.text}</p>}
  </div>;
}
function FunderCard({row,dir,workspace,onSaved}){
  const {d,info,records}=row,tags=info?.tags||{},m=info?.monitor,st=info?.study||null,first=records[0]?.fields||{},relevance=String(d['ملاءمة قلبي']||'');
  const place=[first['المدينة'],first['المنطقة']&&first['المنطقة']!==first['المدينة']?first['المنطقة']:''].filter(Boolean).join('، ')||(records.length?'':d['المدينة']||'');
  const verified=String(d['آخر تحقق بواسطة الجمعية']||'').trim(),uid=useId();
  // What they fund: the study's words when there is a study, otherwise the support areas on file.
  const dirAreas=stated(first['مجالات الدعم'])||stated(d['مجالات الدعم']);
  const what=stated(st?.fundsWhat)?['ما يموّلون',st.fundsWhat]:dirAreas?['مجالات الدعم',dirAreas]:null;
  const site=st?.officialSite||records.map(r=>r.website).find(w=>w?.url&&w.status!=='needs-fix')?.url||d['رابط الموقع الرسمي']||'';
  const applyUrl=st?.applicationUrl||d['رابط التقديم']||'';
  const primary=applyUrl?{href:applyUrl,label:st?.applicationUrl?(st.channel==='portal'?'فتح بوابة التقديم':'فتح رابط التقديم'):'فتح الرابط المسجل'}:site?{href:site,label:'زيارة الموقع'}:null;
  const next=stated(st?.nextStep);
  // «كيف تتقدّم»: channel → cycle/window → deadline, only what was announced.
  const channel=st?(STUDY_CHANNEL[st.channel]||stated(st.channel)):stated(d['قناة التقديم']);
  const cycle=stated(st?st.cycle:d['دورة التقديم']),deadline=stated(st?st.deadline:d['الموعد النهائي']),open=st?.openNow;
  const steps=[
    channel&&(channel.length<=24?{icon:'send',title:`قناة التقديم: ${channel}`,detail:stated(st?.applicationNotes)}:{icon:'send',title:'قناة التقديم',detail:[channel,stated(st?.applicationNotes)].filter(Boolean).join(' — ')}),
    (cycle||open==='yes'||open==='no')&&{icon:'clock',title:open==='yes'?'النافذة مفتوحة الآن':open==='no'?'النافذة مغلقة الآن':'الدورة / النافذة',detail:cycle,now:open==='yes'},
    deadline&&{icon:'calendar',title:'الموعد النهائي',detail:deadline},
  ].filter(Boolean);
  // Fields the funder (or the file) leaves blank are not printed; one line names them instead.
  const missing=(st?[['ما يموّلون',st.fundsWhat],['قناة التقديم',st.channel],['الدورة',st.cycle],['الموعد',st.deadline],['حجم المنحة',st.grantSize],['شروط الأهلية',st.eligibility],['المستندات',st.requiredDocuments],['النطاق الجغرافي',st.geographicScope]]:[['قناة التقديم',d['قناة التقديم']],['الموعد',d['الموعد النهائي']]]).filter(([,v])=>Array.isArray(v)?!v.length:!stated(v)).map(([label])=>label);
  // Contacts as one row of buttons; every number, address and spelling stays in «من الدليل» / «من الموقع الرسمي».
  const phone=[...records.flatMap(r=>dialableNumbers(r.fields?.['الهاتف'])),...dialableNumbers(st?.contacts?.phone)][0];
  const email=[...records.flatMap(r=>emailsIn(r.fields?.['البريد الإلكتروني'])),...emailsIn(st?.contacts?.email)][0];
  const social=records.flatMap(r=>socialLinks(r.fields?.['حساب التواصل']))[0];
  const contacts=[phone&&{href:`tel:${phone}`,icon:'phone',label:'اتصال',aria:`اتصال بالرقم ${phone}`},email&&{href:`mailto:${email}`,icon:'mail',label:'بريد',aria:`مراسلة ${email}`},site&&{href:site,icon:'globe',label:'الموقع',aria:`الموقع: ${siteLabel(site)}`,ext:true},social&&{href:social,icon:'chat',label:'حساب التواصل',aria:`حساب التواصل: ${siteLabel(social)}`,ext:true}].filter(Boolean);
  const eligibility=st?.eligibility||[],documents=st?.requiredDocuments||[],scope=stated(st?.geographicScope);
  const verifiedText=verified?`تحقق الفريق · ${formatDate(d['آخر تحقق'])} (${verified})`:'';
  const sk=info?.standing?.key||'';
  const scopeLine=info?.scope&&info.scope.kind!=='not-stated'&&<p className={`scope-line${info.scope.excludesRiyadh?' is-out':''}`}><b>نطاق الدعم الجغرافي:</b> {info.scope.label}{info.scope.text?` — ${info.scope.text}`:''} · المصدر: {info.scope.basis==='official'?(info.scope.sourceUrl?<a href={info.scope.sourceUrl} target="_blank" rel="noopener noreferrer">الموقع الرسمي</a>:'الموقع الرسمي'):'دليل الجهات المانحة'}{info.scope.checkedAt?` ${formatDate(info.scope.checkedAt)}`:''}{info.scope.excludesRiyadh?' · مستبعدة من توصيات الحالات':''}</p>;
  return <article className={`org-card org-row dir-card${sk?` is-${sk}`:''}`}>
    <header className="org-main dir-head">
      <div className="dir-title-row"><a className="org-name" href={`/organization.html?id=${d.id}`}>{d['الجهة']}</a>{info?.fit&&<span className={`fit-badge fit-${info.fit.level}`} title={[...info.fit.reasons,...info.fit.cautions].join(' · ')||info.fit.label}>{info.fit.label}</span>}</div>
      {[d['التصنيف'],place].filter(Boolean).length>0&&<p>{[d['التصنيف'],place].filter(Boolean).join(' · ')}</p>}
      {/* One line: where it stands, then what to do. The why and the sources are under «التفاصيل». */}
      {info?.standing&&<p className={`standing-line standing-${info.standing?.key}`}>{info.standing&&<b>{info.standing.label}</b>}{(next||info?.standing?.next)&&<span className="dir-next-inline">{next||info.standing.next}</span>}</p>}
      {info?.check?.conflicts?.length>0&&<p className="check-conflict" role="note"><Icon name="bell" size={14}/> تعارض بين الدليل والموقع الرسمي: {info.check.conflicts[0]}. خارج الترشيح حتى يحسمه الفريق.</p>}
    </header>
    {primary&&<a className="button dir-primary" href={primary.href} target="_blank" rel="noopener noreferrer">{primary.label} <Icon name="external" size={15}/></a>}
    <details className="q-disclosure org-more"><summary>التفاصيل</summary>
      <div className="dir-about">
        {info?.standing&&<p className="dir-note">{info.standing.reason} · {info.standing.source}{info.standing.checkedAt?` ${formatDate(info.standing.checkedAt)}`:''}</p>}
        {scopeLine}
        {info?.fit?.reasons?.length>0&&<p className="fit-why">{info.fit.reasons.join(' · ')}</p>}
  {what&&<ClampText className="dir-what"><b>{what[0]}:</b> {what[1]}</ClampText>}
        {what&&<p className="fact-source">{st&&stated(st.fundsWhat)?<>المصدر: {(st.basisUrl||st.sources?.[0]||st.officialSite)?<a href={st.basisUrl||st.sources?.[0]||st.officialSite} target="_blank" rel="noopener noreferrer">الموقع الرسمي <Icon name="external" size={11}/></a>:'الموقع الرسمي'}{st.checkedAt?` · فُحص ${formatDate(st.checkedAt)}`:' · تاريخ الفحص غير مسجل'}{st.checkStatus==='failed'?' · تعذّر الفحص الأخير':''}</>:<>المصدر: دليل الجهات المانحة (غير متحقق من الموقع الرسمي)</>}</p>}
        <div className="q-chip-row">
          {studyChips(st)}
          {tags.health&&st?.health!=='yes'&&<Chip tone="teal" qicon="clinic" title={tags.health.source}>مجال صحي</Chip>}
          {tags.supportsCharities&&<Chip tone="muted" title={tags.supportsCharities.source}>تدعم الجمعيات</Chip>}
          {verified&&<Chip tone="ok" qicon="verified" title={`تحقق ${verified}`}>تحقق الفريق {formatDate(d['آخر تحقق'])}</Chip>}
        </div>
      </div>
      <div className="dir-body">
        {(steps.length>0||missing.length>0)&&<section className="dir-how" aria-labelledby={`${uid}-how`}>
          <h4 className="dir-h" id={`${uid}-how`}>كيف تتقدّم</h4>
          {steps.length>0&&<ol className="q-journey dir-journey">{steps.map(s=><li key={s.icon} className={s.now?'now':undefined}><span className="q-j-dot"><Icon name={s.icon} size={17}/></span><div className="q-j-text"><b>{s.title}</b>{s.now&&<span className="q-j-now">الآن</span>}{s.detail&&<ClampText className="dir-j-detail">{s.detail}</ClampText>}</div></li>)}</ol>}
          {missing.length>0&&<p className="dir-missing">{st?'لم تُعلن الجهة':'غير مسجل في الملف'}: {missing.join('، ')}</p>}
        </section>}
        {contacts.length>0&&<section className="dir-reach" aria-labelledby={`${uid}-reach`}>
          <h4 className="dir-h" id={`${uid}-reach`}>التواصل</h4>
          <div className="dir-contact-row">{contacts.map(x=><a key={x.icon} className="dir-contact" href={x.href} aria-label={x.aria} title={x.aria} target={x.ext?'_blank':undefined} rel={x.ext?'noopener noreferrer':undefined}><Icon name={x.icon} size={20}/><span>{x.label}</span></a>)}</div>
          {records.length>0&&dir?.typoNote&&<p className="dir-typo-line" role="note"><QIcon name="about" size={14}/> {dir.typoNote}</p>}
        </section>}
      </div>
      <div className="dir-secs">
        {(eligibility.length>0||scope)&&<DirSec title="شروط الأهلية" count={eligibility.length}>{eligibility.length>0&&<StudyList items={eligibility}/>}{scope&&<p className="dir-note"><b>النطاق الجغرافي:</b> {scope}</p>}<p className="dir-prov">{st.confirmation?.text}</p></DirSec>}
        {documents.length>0&&<DirSec title="المستندات المطلوبة" count={documents.length}><StudyList items={documents}/><p className="dir-prov">{st.confirmation?.text}</p></DirSec>}
        {st&&<DirSec title="من الموقع الرسمي"><StudyFacts st={st}/></DirSec>}
        {records.length>0&&<DirSec title="من الدليل"><DirectoryFacts records={records} dir={dir} verifiedText={verifiedText} skip={what?.[0]==='مجالات الدعم'?['مجالات الدعم']:[]}/></DirSec>}
        {st&&<DirSec title="المصادر" count={st.sources?.length||0}>{st.sources?.length?<ul className="dir-source-list">{st.sources.map(u=><li key={u}><a href={u} target="_blank" rel="noopener noreferrer" dir="ltr">{siteLabel(u)} <Icon name="external" size={13}/></a></li>)}</ul>:<p className="dir-note">لا مصادر صالحة في الدراسة.</p>}{st.sourcesDropped>0&&<p className="dir-prov">أُسقط {countLabel(st.sourcesDropped,'رابط غير صالح')} من الدراسة.</p>}</DirSec>}
        <DirSec title="المتابعة والتحقق">
          <div className="q-chip-row">
            {relevance&&relevance.length<=24&&<Chip tone="teal" qicon="heart" title="الملاءمة لقلبي (حقل «ملاءمة قلبي»)">{relevance}</Chip>}
            {records.length>0&&<Chip tone="sand" title={dir?.provenance}>من الدليل</Chip>}
            {verified&&<Chip tone="ok" qicon="verified" title={`تحقق ${verified}`}>تحقق الفريق {formatDate(d['آخر تحقق'])}</Chip>}
            {monitorChip(m)}
          </div>
          {m?.status==='monitored'&&<p className="dir-prov">الرصد الآلي{m.urlFrom==='study'?<> (صفحة الرصد من دراسة الموقع: <bdi dir="ltr">{m.url}</bdi>)</>:''}: {m.sharedWith?`يُفحص الموقع ضمن «${m.sharedWith}» · `:''}{m.lastAttemptAt?`آخر محاولة ${formatDateTime(m.lastAttemptAt)} (${m.lastResult==='success'?'نجحت':m.lastResult==='blocked-by-robots'?'الموقع يمنع الفحص الآلي':'تعذرت'})`:'لم يُفحص بعد'}{m.nextDueAt?` · الفحص القادم بعد ${formatDate(m.nextDueAt)}`:''}{m.tier&&m.tier!=='normal'?` · يُفحص ${TIER_TEXT[m.tier]||''}`:''}</p>}
          {d['رابط التقديم']&&d['رابط التقديم']!==primary?.href&&<p className="dir-note">الرابط المسجل: <InlineLinks items={[{href:d['رابط التقديم'],text:siteLabel(d['رابط التقديم']),ext:true}]}/></p>}
          <FunderTracking d={d} info={info} workspace={workspace} onSaved={onSaved}/>
        </DirSec>
      </div>
      <div className="org-actions"><a className="inline-link" href={`/organization.html?id=${d.id}`}>ملف الجهة <Icon name="arrow" size={14}/></a></div>
    </details>
  </article>;
}
function DirectoryFileImport({onClose,onImported}){
  const [file,setFile]=useState(null),[preview,setPreview]=useState(null),[result,setResult]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const send=async url=>{clearApiCache();const response=await fetch(url,{method:'POST',body:file,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)}}).catch(()=>{throw new Error('تعذّر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.');});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||'تعذّر إتمام العملية.');return payload;};
  const doPreview=async e=>{e.preventDefault();if(!file)return;setBusy('preview');setError('');setPreview(null);setResult(null);try{setPreview(await send('/api/directory/preview'));}catch(err){setError(err.message);}finally{setBusy('');}};
  const doImport=async()=>{setBusy('import');setError('');try{const out=await send('/api/directory/import');setResult(out);await onImported();}catch(err){setError(err.message);}finally{setBusy('');}};
  const s=preview?.summary;
  return <>
    <form className="form-grid dir-import" onSubmit={doPreview}>
      <p className="dir-prov">ارفع ملف الدليل (xlsx) كما وصل. تُقرأ ورقة «قاعدة البيانات» وتُعرض معاينة قبل أي حفظ. لا تُحذف جهة ولا تُعدّل بيانات جهة مسجلة؛ الصفوف المطابقة تُلحق بها «من الدليل».</p>
      <label className="form-field">ملف الدليل<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e=>{setFile(e.target.files?.[0]||null);setPreview(null);setResult(null);}} required/></label>
      <Button type="submit" variant={preview?'secondary':'primary'} disabled={!file||busy==='preview'}>{busy==='preview'?'جارٍ قراءة الملف…':'معاينة الاستيراد'}</Button>
      {error&&<p className="form-error" role="alert">{error}</p>}
    </form>
    {s&&!result&&<section className="dir-preview" aria-label="معاينة الاستيراد" aria-live="polite">
      <div className="q-figures dir-figures">
        <FigureTile value={s.rows} label="صفًا في الملف"/>
        <FigureTile value={s.newFunders} label="جهة جديدة"/>
        <FigureTile value={s.matched} label="مطابقة لجهة مسجلة"/>
        <FigureTile value={s.skipped} label="متخطاة"/>
      </div>
      <dl className="q-facts">
        <div><dt>صفوف لجهة تكررت في الملف (تُلحق بالجهة نفسها)</dt><dd>{formatNumber(s.sameName)}</dd></div>
        <div><dt>مستوردة من قبل بلا تغيير</dt><dd>{formatNumber(s.unchanged)}</dd></div>
        <div><dt>تحديث بيانات الدليل (من ملف أحدث)</dt><dd>{formatNumber(s.updated)}</dd></div>
        <div><dt>صفوف لها موقع</dt><dd>{formatNumber(s.websites)}</dd></div>
        <div><dt>روابط قُرئت من نص فيه إضافات</dt><dd>{formatNumber(s.urlExtracted)}</dd></div>
        <div><dt>رابط يحتاج تصحيحًا</dt><dd>{formatNumber(s.urlNeedsFix)}</dd></div>
        <div><dt>حساب تواصل فقط (لا يُفحص)</dt><dd>{formatNumber(s.socialOnly)}</dd></div>
        <div><dt>الجهات بعد الاستيراد</dt><dd>{formatNumber(s.funders)} · كلها «ملائمة»</dd></div>
        <div><dt>وسم «مجال صحي» (من الدليل)</dt><dd>{formatNumber(s.health)}</dd></div>
        <div><dt>وسم «تدعم الجمعيات» (من الدليل)</dt><dd>{formatNumber(s.supportsCharities)}</dd></div>
        <div><dt>مواقع تدخل الرصد الآلي</dt><dd>{countLabel(s.monitoredSites,'موقع',true)} — كل دورة {formatNumber(s.monitorTiers.health)} · أسبوعيًا {formatNumber(s.monitorTiers.weekly)}</dd></div>
      </dl>
      <p className="dir-prov">كل جهة مستوردة تُسجَّل «ملائمة» لقلبي، ويمكن تغييرها لكل جهة من ملف الجهة. الوسمان «مجال صحي» و«تدعم الجمعيات» معلومة من نص الدليل فقط. كل موقع صالح يُفحص أسبوعيًا على الأقل (جهات المجال الصحي في كل دورة)، ولا يُفحص أكثر من {countLabel(s.batch,'موقع',true)} في الجولة الواحدة؛ حسابات التواصل لا تُفحص.</p>
      <p className="dir-typo" role="note"><QIcon name="about" size={16}/> في الأدلة الأصلية أخطاء طباعية في بعض الأرقام والإيميلات؛ تأكد منها قبل التواصل. كل جهة مستوردة تبدأ «غير متحقق».</p>
      {preview.matched.length>0&&<details className="q-disclosure"><summary>المطابقة لجهات مسجلة ({formatNumber(preview.matched.length)})</summary><ul className="clean-list">{preview.matched.map(x=><li key={x.row}>{x.name} ← {x.matchedName} <small>(مطابقة {x.matchBy==='site'?'بالموقع':'بالاسم'} · صف {x.row})</small></li>)}</ul></details>}
      {preview.urlNeedsFix.length>0&&<details className="q-disclosure"><summary>روابط تحتاج تصحيحًا ({formatNumber(preview.urlNeedsFix.length)})</summary><ul className="clean-list">{preview.urlNeedsFix.map(x=><li key={x.row}>{x.name}: <bdi dir="ltr">{x.raw}</bdi> <small>{x.note}</small></li>)}</ul></details>}
      {preview.urlExtracted.length>0&&<details className="q-disclosure"><summary>روابط قُرئت مع تعديل ({formatNumber(preview.urlExtracted.length)})</summary><ul className="clean-list">{preview.urlExtracted.map(x=><li key={x.row}>{x.name}: <bdi dir="ltr">{x.raw}</bdi> ← <bdi dir="ltr">{x.url}</bdi> <small>{x.note}</small></li>)}</ul></details>}
      {preview.skipped.length>0&&<details className="q-disclosure" open><summary>صفوف متخطاة ({formatNumber(preview.skipped.length)})</summary><ul className="clean-list">{preview.skipped.map(x=><li key={x.row}>صف {x.row}{x.name?` (${x.name})`:''}: {x.reason}</li>)}</ul></details>}
      {preview.similar.length>0&&<details className="q-disclosure"><summary>أسماء قريبة من جهات مسجلة ({formatNumber(preview.similar.length)})</summary><ul className="clean-list">{preview.similar.map(x=><li key={x.row}>{x.name} ~ {x.similarTo}</li>)}</ul></details>}
      <div className="modal-actions"><Button type="button" onClick={onClose}>إلغاء</Button><Button type="button" variant="primary" disabled={busy==='import'||preview.nothingToDo} onClick={doImport}>{busy==='import'?'جارٍ الاستيراد…':preview.nothingToDo?'لا جديد للاستيراد':'تأكيد الاستيراد'}</Button></div>
    </section>}
    {result&&<div className="dir-result" role="status"><Notice tone="green">{result.changed?`تم الاستيراد: ${countLabel(result.counts.created,'جهة جديدة')}، و${formatNumber(result.counts.attached)} صفًا أُلحق بجهات موجودة، و${formatNumber(result.counts.updated)} تحديثًا. أُخذت نسخة احتياطية قبل الحفظ.`:result.message}</Notice><div className="modal-actions"><Button type="button" variant="primary" onClick={onClose}>عرض الجهات</Button></div></div>}
  </>;
}
function StudyImport({onClose,onImported}){
  const [files,setFiles]=useState([]),[preview,setPreview]=useState(null),[result,setResult]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const payload=async()=>({files:await Promise.all(files.map(async f=>({name:f.name,text:await f.text()})))});
  const doPreview=async e=>{e.preventDefault();if(!files.length)return;setBusy('preview');setError('');setPreview(null);setResult(null);try{setPreview(await api('/api/directory/study/preview',{method:'POST',body:JSON.stringify(await payload())}));}catch(err){setError(err.message);}finally{setBusy('');}};
  const doImport=async()=>{setBusy('import');setError('');try{const out=await api('/api/directory/study/import',{method:'POST',body:JSON.stringify(await payload())});setResult(out);await onImported();}catch(err){setError(err.message);}finally{setBusy('');}};
  const s=preview?.summary;
  return <>
    <form className="form-grid dir-import" onSubmit={doPreview}>
      <p className="dir-prov">ارفع ملفات «دراسة الموقع الرسمي» (jsonl، ملف أو أكثر، أو ملف json مدمج). تُطابق كل دراسة بجهة الدليل برقمها «م» واسمها، وتُحفظ قسمًا مستقلًا بتاريخها ومصادرها. لا تُغيَّر بيانات الجهة ولا ما أدخله الفريق، وتظهر الحقائق «من الموقع الرسمي في تاريخ الدراسة — يحتاج تأكيد الفريق» حتى يتحقق الفريق.</p>
      <label className="form-field">ملفات الدراسة<input type="file" multiple accept=".jsonl,.json,application/json,application/x-ndjson,text/plain" onChange={e=>{setFiles([...(e.target.files||[])]);setPreview(null);setResult(null);}} required/></label>
      <Button type="submit" variant={preview?'secondary':'primary'} disabled={!files.length||busy==='preview'}>{busy==='preview'?'جارٍ قراءة الملفات…':'معاينة الاستيراد'}</Button>
      {error&&<p className="form-error" role="alert">{error}</p>}
    </form>
    {s&&!result&&<section className="dir-preview" aria-label="معاينة استيراد الدراسة" aria-live="polite">
      <div className="q-figures dir-figures">
        <FigureTile value={s.entries} label="دراسة في الملفات"/>
        <FigureTile value={s.newStudies} label="دراسة جديدة"/>
        <FigureTile value={s.updated} label="تحديث لدراسة"/>
        <FigureTile value={s.skipped} label="متخطاة"/>
      </div>
      <dl className="q-facts">
        <div><dt>محفوظة من قبل بلا تغيير</dt><dd>{formatNumber(s.unchanged)}</dd></div>
        <div><dt>أقدم من المحفوظ (لا تُستبدل)</dt><dd>{formatNumber(s.older)}</dd></div>
        <div><dt>الجهات التي تصلها دراسة</dt><dd>{formatNumber(s.funders)}</dd></div>
        <div><dt>مطابقة بالاسم وحده / بالرقم واسم قريب</dt><dd>{formatNumber(s.matchedByName)} / {formatNumber(s.matchedSimilarName)}</dd></div>
        <div><dt>يدعم الصحة / يدعم العلاج (حسب الموقع)</dt><dd>{formatNumber(s.health)} / {formatNumber(s.treatment)}</dd></div>
        <div><dt>بوابة تقديم / نافذة مفتوحة</dt><dd>{formatNumber(s.portal)} / {formatNumber(s.openNow)}</dd></div>
        <div><dt>صفحة رصد مقترحة تحل محل الصفحة الرئيسية</dt><dd>{formatNumber(s.monitorUrls)}{s.monitorUrlRejected?` · ${formatNumber(s.monitorUrlRejected)} رابط رصد غير صالح أُهمل`:''}</dd></div>
        <div><dt>مواقع بها مشكلة (لا تعمل، متوقفة، ليست رسمية…)</dt><dd>{formatNumber(s.siteProblems)}</dd></div>
      </dl>
      {preview.skipped.length>0&&<details className="q-disclosure" open><summary>متخطاة ({formatNumber(s.skipped)})</summary><ul className="clean-list">{preview.skipped.map((x,i)=><li key={i}>{x.where}{x.name?` (${x.no?`${x.no} · `:''}${x.name})`:''}: {x.reason}</li>)}</ul></details>}
      {preview.older.length>0&&<details className="q-disclosure"><summary>أقدم من المحفوظ ({formatNumber(preview.older.length)})</summary><ul className="clean-list">{preview.older.map((x,i)=><li key={i}>{x.name}: {x.reason}</li>)}</ul></details>}
      {preview.matchedByName.length>0&&<details className="q-disclosure" open><summary>مطابقة تحتاج نظرة ({formatNumber(preview.matchedByName.length)})</summary><ul className="clean-list">{preview.matchedByName.map((x,i)=><li key={i}>{x.name} ← {x.directoryName} <small>({x.matchBy==='name'?`الرقم ${x.no||'—'} غير موجود في الدليل؛ طوبق بالاسم`:`الرقم ${x.no} نفسه والاسم يختلف بحرف أو حرفين`})</small></li>)}</ul></details>}
      {preview.siteProblems.length>0&&<details className="q-disclosure"><summary>مواقع بها مشكلة ({formatNumber(preview.siteProblems.length)})</summary><ul className="clean-list">{preview.siteProblems.map((x,i)=><li key={i}>{x.name}: {STUDY_SITE[x.status]||x.status}</li>)}</ul></details>}
      <div className="modal-actions"><Button type="button" onClick={onClose}>إلغاء</Button><Button type="button" variant="primary" disabled={busy==='import'||preview.nothingToDo} onClick={doImport}>{busy==='import'?'جارٍ الاستيراد…':preview.nothingToDo?'لا جديد للاستيراد':'تأكيد استيراد الدراسة'}</Button></div>
    </section>}
    {result&&<div className="dir-result" role="status"><Notice tone="green">{result.changed?`تم: ${formatNumber(result.counts.added)} دراسة جديدة، و${formatNumber(result.counts.updated)} تحديثًا. أُخذت نسخة احتياطية قبل الحفظ.`:result.message}</Notice><div className="modal-actions"><Button type="button" variant="primary" onClick={onClose}>عرض الجهات</Button></div></div>}
  </>;
}
function DirectoryImport({onClose,onImported,initial='directory'}){
  const [mode,setMode]=useState(initial);
  return <Modal title="استيراد دليل الجهات" onClose={onClose}>
    <div className="dir-import-mode"><FilterChips label="ما الذي تستورده" value={mode} onChange={setMode} options={[['directory','دليل الجهات (xlsx)'],['study','دراسة الموقع الرسمي (jsonl)']]}/></div>
    {mode==='directory'?<DirectoryFileImport onClose={onClose} onImported={onImported}/>:<StudyImport onClose={onClose} onImported={onImported}/>}
  </Modal>;
}
/** Funders recorded twice. The team picks which record stays; the other is hidden and its links move over. */
function DuplicateFunders({onMerged}){
  const [state,setState]=useState(null),[busy,setBusy]=useState(''),[msg,setMsg]=useState(null),[keep,setKeep]=useState({});
  const load=useCallback(()=>api('/api/donors/duplicates').then(setState).catch(()=>setState({groups:[],total:0})),[]);
  useEffect(()=>{load();},[load]);
  if(!state?.total)return msg?<Notice tone={msg.tone}>{msg.text}</Notice>:null;
  const merge=async(g,i)=>{
    const keepId=keep[i]??g.funders[0].id,others=g.funders.filter(f=>f.id!==keepId);
    let by='';try{by=localStorage.getItem(FIT_BY_KEY)||'';}catch{}
    if(!by){by=(window.prompt('اسمك (يُسجَّل مع قرار الدمج):')||'').trim();if(!by)return;try{localStorage.setItem(FIT_BY_KEY,by);}catch{}}
    const kept=g.funders.find(f=>f.id===keepId);
    if(!window.confirm(`تبقى «${kept.name}»، وتُخفى ${others.map(f=>`«${f.name}»`).join(' و')} وتنتقل متابعتها إليها. تُحفظ نسخة أمان قبل الدمج. متابعة؟`))return;
    setBusy(String(i));setMsg(null);
    try{for(const f of others)await api('/api/donors/merge',{method:'POST',body:JSON.stringify({keep:keepId,merge:f.id,by})});setMsg({tone:'green',text:`دُمجت السجلات في «${kept.name}».`});await load();await onMerged?.();}
    catch(e){setMsg({tone:'red',text:e.message});}finally{setBusy('');}
  };
  return <details className="q-disclosure dup-funders">
    <summary>جهات مسجلة مرتين محتملًا · {formatNumber(state.total)}</summary>
    <p className="q-muted">اختر السجل الذي يبقى. السجل الآخر لا يُحذف: يُخفى وتنتقل إليه حالة الطلب وقرار الملاءمة والمهام وسجلات الدليل. تأكد أنهما الجهة نفسها قبل الدمج.</p>
    {msg&&<Notice tone={msg.tone}>{msg.text}</Notice>}
    <ol className="dup-list">{state.groups.slice(0,30).map((g,i)=><li key={g.funders.map(f=>f.id).join('-')}>
      <small className="dup-why">{g.why}</small>
      <div className="dup-options" role="radiogroup" aria-label="السجل الذي يبقى">{g.funders.map(f=><label key={f.id} className={`dup-option${(keep[i]??g.funders[0].id)===f.id?' is-on':''}`}>
        <input type="radio" name={`dup-${i}`} checked={(keep[i]??g.funders[0].id)===f.id} onChange={()=>setKeep(k=>({...k,[i]:f.id}))}/>
        <span><a href={`/organization.html?id=${f.id}`} target="_blank" rel="noopener noreferrer"><strong>{f.name}</strong></a><small>{[f.site&&f.site.replace(/^https?:\/\//,''),f.records?`${formatNumber(f.records)} سجل في الدليل`:''].filter(Boolean).join(' · ')||'—'}</small></span>
      </label>)}</div>
      <Button onClick={()=>merge(g,i)} disabled={Boolean(busy)}>{busy===String(i)?'جارٍ الدمج…':'ادمج في السجل المختار'}</Button>
    </li>)}</ol>
  </details>;
}
function Organizations({data,workspace,mutate,reloadDonors,reloadWorkspace}) {
  const params=new URLSearchParams(location.search);
  const [query,setQuery]=useState(()=>params.get('q')||''),[view,setView]=useState(()=>['directory','health','supports','studied'].includes(params.get('view'))?params.get('view'):''),[type,setType]=useState(''),[region,setRegion]=useState(''),[verification,setVerification]=useState(''),[filtersOpen,setFiltersOpen]=useState(false),[standingKey,setStandingKey]=useState(()=>STANDING_KEYS.includes(params.get('standing'))?params.get('standing'):''),[fitLevel,setFitLevel]=useState(()=>['high','medium','low','unknown'].includes(params.get('fit'))?params.get('fit'):''),[sortBy,setSortBy]=useState('fit');
  const [newOpen,setNewOpen]=useState(false),[newError,setNewError]=useState(''),[saving,setSaving]=useState(false),[importOpen,setImportOpen]=useState(false);
  const [dir,reloadDirectory,dirError]=useDirectory();
  const recordsByDonor=useMemo(()=>{const map=new Map();for(const record of dir?.records||[]){const key=String(record.donorId);map.set(key,[...(map.get(key)||[]),record]);}return map;},[dir]);
  const rows=useMemo(()=>data.map(d=>{const records=recordsByDonor.get(String(d.id))||[],info=dir?.funders?.[d.id];return {d,records,info,region:records.find(r=>r.fields?.['المنطقة'])?.fields['المنطقة']||'',health:Boolean(info?.tags?.health),supports:Boolean(info?.tags?.supportsCharities)};}),[data,dir,recordsByDonor]);
  const VIEWS={directory:row=>row.records.length>0,health:row=>row.health,supports:row=>row.supports,studied:row=>Boolean(row.info?.study)};
  const matches=(row,skip)=>(skip==='query'||!query||textSearch([row.d['الجهة'],row.d['التصنيف'],row.d['مجالات الدعم'],...row.records.map(r=>Object.values(r.fields||{}).join(' '))],query))&&(skip==='view'||!view||VIEWS[view](row))&&(skip==='standing'||!standingKey||row.info?.standing?.key===standingKey)&&(skip==='fit'||!fitLevel||(fitLevel==='good'?['high','medium'].includes(row.info?.fit?.level):row.info?.fit?.level===fitLevel))&&(skip==='type'||!type||row.d['التصنيف']===type)&&(skip==='region'||!region||(region==='none'?!row.region:row.region===region))&&(!verification||(verification==='verified'?Boolean(String(row.d['آخر تحقق بواسطة الجمعية']||'').trim()):!String(row.d['آخر تحقق بواسطة الجمعية']||'').trim()));
  // Verified funders (approved by a named team member) always come first, whatever the sort.
  const filtered=rows.filter(row=>matches(row)).sort((a,b)=>((b.info?.verification?.verified===true)-(a.info?.verification?.verified===true))||(sortBy==='fit'?(b.info?.fit?.score??-99)-(a.info?.fit?.score??-99):String(a.d['الجهة']).localeCompare(String(b.d['الجهة']),'ar')));
  const countBy=(skip,fn)=>rows.filter(row=>matches(row,skip)&&fn(row)).length;
  const types=[...new Set(rows.map(row=>row.d['التصنيف']).filter(Boolean))].sort((a,b)=>countBy('type',r=>r.d['التصنيف']===b)-countBy('type',r=>r.d['التصنيف']===a));
  const regions=[...new Set(rows.map(row=>row.region).filter(Boolean))].sort((a,b)=>countBy('region',r=>r.region===b)-countBy('region',r=>r.region===a));
  const s=dir?.summary;
  const activeFilters=(view?1:0)+(type?1:0)+(region?1:0)+(verification?1:0)+(standingKey?1:0)+(fitLevel?1:0);
  const addDonor=async e=>{e.preventDefault();setNewError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries());if(!body['رابط الموقع الرسمي']&&!body['رابط مصدر الرصد']){setNewError('أدخل رابط الموقع الرسمي أو رابط صفحة الرصد.');return;}setSaving(true);try{const donor=await mutate('/api/donors','POST',body);await reloadDonors();setNewOpen(false);location.href=`/organization.html?id=${donor.id}`;}catch(error){setNewError(error.message);}finally{setSaving(false);}};
  const onSaved=async()=>{await Promise.all([reloadDonors(),reloadDirectory(),reloadWorkspace?.()]);};
  const clearAll=()=>{setQuery('');setView('');setType('');setRegion('');setVerification('');setStandingKey('');setFitLevel('');};
  const monitoredCount=rows.filter(row=>row.info?.monitor?.status==='monitored').length;
  return <><PageTitle title="جهات الدعم" description="الجهات ومجالات الدعم وروابط التقديم والمتطلبات." action={<div className="action-group"><Button onClick={()=>setImportOpen(true)}><Icon name="document" size={17}/> استيراد<span className="wide-only"> دليل الجهات</span></Button><Button onClick={()=>{setNewError('');setNewOpen(true);}}><Icon name="plus" size={17}/> إضافة جهة<span className="wide-only"> دعم</span></Button></div>}/>
    {dirError&&<Notice tone="red">تعذر تحميل بيانات الدليل: {dirError}</Notice>}
    {s&&s.records>0&&<details className="q-howto"><summary><span>الدليل ودراسة المواقع والرصد الآلي</span><b>عن البيانات</b></summary><p className="q-count-line dir-monitor-line">من الدليل {countLabel(s.funders,'جهة')}، كلها «ملائمة» · الرصد الآلي يتابع {countLabel(s.monitoredSites,'موقع',true)} ({formatNumber(s.monitoredByTier.health)} كل دورة، {formatNumber(s.monitoredByTier.weekly)} أسبوعيًا، بحد {countLabel(dir.batch,'موقع',true)} في الجولة) · بلا موقع {formatNumber(s.noSite+s.socialOnly)}{s.needsFix?` · روابط تحتاج تصحيحًا ${formatNumber(s.needsFix)}`:''}{s.study?.funders?` · دراسة الموقع الرسمي لـ${countLabel(s.study.funders,'جهة',true)} (يدعم الصحة ${formatNumber(s.study.health)}، بوابة تقديم ${formatNumber(s.study.portal)}، نافذة مفتوحة ${formatNumber(s.study.openNow)})`:''} · الرصد الآلي لـ${countLabel(monitoredCount,'جهة',true)}</p></details>}
    <section className="opp-list-section" aria-label="البحث والتصفية">
      <div className="opp-toolbar"><SearchBox value={query} onChange={setQuery} placeholder="ابحث بالاسم أو المجال أو المدينة"/><button type="button" className="button opp-filter-toggle" aria-expanded={filtersOpen} aria-controls="org-filters" onClick={()=>setFiltersOpen(v=>!v)}><Icon name="filter" size={17}/>تصفية{activeFilters>0&&<span className="q-count">{activeFilters}</span>}</button></div>
      {/* One list of the views the team uses; the detailed fit and standing chips are inside «تصفية». */}
      {s?.fit&&<div className="dir-filter-group is-quick"><span>اعرض</span><FilterChips label="اعرض" value={!standingKey&&['good','unknown',''].includes(fitLevel)?fitLevel:standingKey==='apply'&&!fitLevel?'open':'custom'} onChange={v=>{setStandingKey(v==='open'?'apply':'');setFitLevel(v==='good'||v==='unknown'?v:'');}} options={[['','الكل'],['good','المناسبة لنا',countBy('fit',row=>['high','medium'].includes(row.info?.fit?.level))],['open','بابها مفتوح',countBy('standing',row=>row.info?.standing?.key==='apply')],['unknown','تحتاج حسم',countBy('fit',row=>row.info?.fit?.level==='unknown')]]}/></div>}
      <div id="org-filters" className={`opp-filters dir-filters${filtersOpen?' is-open':''}`}>
      {s?.fit&&<div className={`dir-filter-group`}><span>الملاءمة لقلبي</span><FilterChips label="الملاءمة لقلبي" value={fitLevel} onChange={v=>setFitLevel(v===fitLevel?'':v)} options={[['','الكل'],['high','عالية',countBy('fit',row=>row.info?.fit?.level==='high')],['medium','متوسطة',countBy('fit',row=>row.info?.fit?.level==='medium')],['unknown','غير محسومة',countBy('fit',row=>row.info?.fit?.level==='unknown')],['low','ضعيفة',countBy('fit',row=>row.info?.fit?.level==='low')]]}/></div>}
      {s?.standing&&<div className={`dir-filter-group`}><span>أين تقف الجهة</span><FilterChips label="أين تقف الجهة" value={standingKey} onChange={v=>setStandingKey(v===standingKey?'':v)} options={[['','الكل'],...STANDING_KEYS.map(key=>[key,s.standing.labels[key],countBy('standing',row=>row.info?.standing?.key===key)])]}/></div>}
        <div className="dir-filter-group"><span>المصدر والمجال</span><FilterChips label="المصدر والمجال" value={view} onChange={v=>setView(v===view?'':v)} options={[['','الكل'],['directory','من الدليل',countBy('view',VIEWS.directory)],['health','مجال صحي',countBy('view',VIEWS.health)],['supports','تدعم الجمعيات',countBy('view',VIEWS.supports)],...(s?.study?.funders?[['studied','دُرس موقعها',countBy('view',VIEWS.studied)]]:[])]}/></div>
        <div className="dir-filter-group"><span>النوع</span><FilterChips label="نوع الجهة" value={type} onChange={v=>setType(v===type?'':v)} options={[['','كل الأنواع'],...types.map(x=>[x,x,countBy('type',r=>r.d['التصنيف']===x)])]}/></div>
        <div className="dir-filter-group"><span>المنطقة</span><FilterChips label="المنطقة" value={region} onChange={v=>setRegion(v===region?'':v)} options={[['','كل المناطق'],...regions.map(x=>[x,x,countBy('region',r=>r.region===x)]),['none','غير محددة',countBy('region',r=>!r.region)]]}/></div>
        <label className="filter-select-label">تحقق الفريق<select value={verification} onChange={e=>setVerification(e.target.value)}><option value="">كل الحالات</option><option value="verified">سجّل الفريق تحققًا</option><option value="unverified">لم يسجّل الفريق تحققًا</option></select></label>
      </div>
      <p className="q-count-line">{countLabel(filtered.length,'جهة')}{activeFilters||standingKey||fitLevel||query?<> · <button type="button" className="dir-clear" onClick={clearAll}>مسح التصفية</button></>:null}<label className="sort-select">الترتيب<select value={sortBy} onChange={e=>setSortBy(e.target.value)}><option value="fit">الأنسب لقلبي أولًا</option><option value="name">أبجديًا</option></select></label></p>
    </section>
    <DuplicateFunders onMerged={async()=>{await Promise.all([reloadDonors(),reloadDirectory(),reloadWorkspace?.()]);}}/>
    <ShowMore className="org-list" items={filtered} limit={12}>{row=><FunderCard key={row.d.id} row={row} dir={dir} workspace={workspace} onSaved={onSaved}/>}</ShowMore>
    {!filtered.length&&<Empty title="لا توجد جهات تطابق البحث" action={<Button onClick={clearAll}>مسح التصفية</Button>}>جرّب كلمة أخرى أو خفّف التصفية.</Empty>}
    {importOpen&&<DirectoryImport onClose={()=>setImportOpen(false)} onImported={async()=>{await Promise.all([reloadDonors(),reloadDirectory()]);}}/>}
    {newOpen&&<Modal title="إضافة جهة دعم" onClose={()=>setNewOpen(false)}><form className="form-grid form-wide" onSubmit={addDonor}><Notice>أضف الرابط الرسمي ومصدر الرصد؛ ستدخل الجهة في الفحص الآلي القادم وتظهر بحاجة إلى تحقق الفريق.</Notice><FormField label="اسم الجهة" name="الجهة" required/><FormField label="تصنيف الجهة" name="التصنيف" placeholder="حكومية / مؤسسة مانحة / شركة CSR / وقف"/><FormField label="المدينة أو النطاق" name="المدينة" placeholder="المملكة / الرياض / جميع المناطق"/><FormField label="مجالات الدعم" name="مجالات الدعم" placeholder="الصحة، دعم الجمعيات…"/><FormField label="نوع الدعم" name="نوع الدعم" placeholder="منح مشاريع / عيني / شراكة"/><FormField label="طبيعة المسار" name="طبيعة المسار"><select name="طبيعة المسار" defaultValue={donorRouteOptions[0]}>{donorRouteOptions.map(option=><option key={option}>{option}</option>)}</select></FormField><FormField label="الموقع الرسمي" name="رابط الموقع الرسمي" type="url" placeholder="https://…"/><FormField label="صفحة الرصد الآلي" name="رابط مصدر الرصد" type="url" placeholder="اتركه فارغًا لاستخدام الموقع الرسمي"/><FormField label="طريقة متابعة المصدر" name="طريقة الرصد"><select name="طريقة الرصد" defaultValue="آلي"><option>آلي</option><option>يدوي</option></select></FormField><FormField label="رابط التقديم المسجل" name="رابط التقديم" type="text" placeholder="https://… أو mailto:البريد الرسمي"/><FormField label="آلية التقديم" name="قناة التقديم" placeholder="بوابة إلكترونية، نموذج، بريد، أو تواصل مباشر"/><FormField label="متطلبات الجهة" name="أبرز المتطلبات" placeholder="كما وردت في المصدر الرسمي"/><FormField label="حالة نافذة التقديم" name="نافذة مفتوحة الآن؟"><select name="نافذة مفتوحة الآن؟" defaultValue="غير محدد">{['غير محدد','نعم','موسمي','لا'].map(x=><option key={x}>{x}</option>)}</select></FormField><FormField label="مصدر التحقق أو الإعلان" name="المصدر/التحقق" placeholder="رابط المصدر أو وصف الإعلان"/><FormField label="مسؤول المتابعة" name="المسؤول" placeholder="اختياري"/>{newError&&<p className="form-error" role="alert">{newError}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setNewOpen(false)}>إلغاء</Button><Button type="submit" variant="primary" disabled={saving}>{saving?'جارٍ الحفظ…':'حفظ وإضافة للمراقبة'}</Button></div></form></Modal>}
  </>;
}

function PathwayCard({d}) {
  const kind=donorRouteKind(d);
  return <article className="pathway-card"><div className="pathway-heading"><div><span className="eyebrow">{kind==='finance'?'تمويل مسترد':kind==='incubator'?'احتضان وتطوير':'تواصل وشراكة'}</span><a href={'/organization.html?id='+d.id}><strong>{d['الجهة']}</strong></a></div><Tag tone={kind==='finance'?'amber':'teal'}>{donorRouteLabel(d)}</Tag></div><p>{donorRouteNote(d)}</p><small>{d['دورة التقديم']||'راجع تفاصيل المسار ومتطلبات الجهة.'}</small>{d['آخر تحقق']&&<small>آخر مراجعة مسجلة للمصدر: {formatDate(d['آخر تحقق'])}</small>}<div className="pathway-actions">{d['رابط التقديم']&&<a className="button primary" href={d['رابط التقديم']} target="_blank" rel="noopener noreferrer">{kind==='finance'?'فتح بوابة التمويل':kind==='incubator'?'صفحة البرامج والتسجيل':'فتح نموذج الشراكة'} <Icon name="external" size={14}/></a>}<a className="inline-link" href={'/organization.html?id='+d.id}>الأهلية والمتطلبات <Icon name="arrow" size={13}/></a></div></article>;
}

function deadlineChipInfo(value) {
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(value||''))return {text:'الموعد غير معلن',tone:'muted',title:'لم يُعلن موعد نهائي في المصدر'};
  const days=Math.round((new Date(`${value}T00:00:00+03:00`)-new Date(`${today()}T00:00:00+03:00`))/86400000),n=formatNumber(days),title=`آخر موعد ${formatDate(value)}`;
  if(days<0)return {text:'انتهى الموعد',tone:'muted',title};
  if(days===0)return {text:'آخر يوم اليوم',tone:'urgent',title};
  if(days===1)return {text:'يغلق غدًا',tone:'urgent',title};
  if(days===2)return {text:'باقي يومان',tone:'urgent',title};
  return {text:`باقي ${n} ${days<=10?'أيام':'يومًا'}`,tone:days<=7?'urgent':days<=30?'warn':'teal',title};
}
function DeadlineChip({value,note}) { const info=!value&&note?{text:note.length>40?'الموعد يحتاج مراجعة':note,tone:'warn',title:`الموعد في المصدر: ${note}`}:deadlineChipInfo(value);return <Chip tone={info.tone} icon="calendar" title={info.title}>{info.text}</Chip>; }
// One status for the card: a decision or submission first, then a closed or undated window, then open.
function combinedStatus(windowState,stage) {
  if(stage==='مقبول')return {text:'مقبول',tone:'ok',icon:'funded'};
  if(stage==='مرفوض')return {text:'مرفوض',tone:'muted'};
  if(stage==='تم التقديم')return {text:'تم التقديم',tone:'teal',icon:'share'};
  if(stage==='قيد المراجعة')return {text:'قيد المراجعة لدى الجهة',tone:'teal',icon:'share'};
  if(stage==='مغلقة'||windowState==='مغلق')return {text:'مغلق',tone:'muted'};
  if(windowState==='يحتاج تحقق')return {text:stage==='قيد التجهيز'?'بلا موعد معلن · قيد التجهيز':'بلا موعد معلن',tone:'sand'};
  if(windowState==='موسمي')return {text:stage==='قيد التجهيز'?'موسمي · قيد التجهيز':'موسمي',tone:'sand'};
  return {text:stage==='قيد التجهيز'?'مفتوح · قيد التجهيز':'مفتوح',tone:'solid'};
}
function StatusChip({windowState,stage}) { const s=combinedStatus(windowState,stage);return <Chip tone={s.tone} qicon={s.icon} title={`النافذة: ${windowStatusText(windowState)} · الطلب: ${stage||'لم يبدأ'}`}>{s.text}</Chip>; }
// Application stages as the app's journey: found → verified → preparing → submitted → decision.
function applicationJourney({stage,windowNote,date,closed}) {
  const order={'مرصودة':0,'يحتاج تحقق':0,'تم التحقق':1,'قيد التجهيز':2,'تم التقديم':3,'قيد المراجعة':3,'مقبول':4,'مرفوض':4,'مغلقة':0}[stage]??0;
  const state=index=>index<=order?(index===order&&order<4?'now':'done'):'todo';
  const steps=[
    {title:'رُصدت الفرصة',icon:'cases',state:'done'},
    {title:'تحقق الفريق من المصدر',icon:'verified',detail:windowNote,state:order>=1?'done':'now'},
    {title:'تجهيز الطلب',icon:'follow',state:state(2)},
    {title:'تقديم الطلب',icon:'share',date:order>=3&&date?formatDate(date):'',state:state(3)},
    {title:stage==='مقبول'?'قُبل الطلب':stage==='مرفوض'?'لم يُقبل الطلب':'قرار الجهة',icon:'funded',state:order>=4?'done':'todo'},
  ];
  if(order===0)steps[1].state=closed||stage==='مغلقة'?'todo':'now';
  if(order===3)steps[4].state='now';
  return steps;
}
// «هل نحن جاهزون؟» on a card: ready, or exactly what is missing, each item linking to where it is fixed.
function VerdictLine({verdict}){
  if(!verdict)return null;
  const review=verdict.manualReview>0&&<p className="verdict-note">{formatNumber(verdict.manualReview)} من بنود الإعلان تحتاج مراجعة يدوية.</p>;
  if(verdict.level.startsWith('ready'))return <div className="verdict is-ready"><p className="verdict-head"><QIcon name="verified" size={15}/><b>{verdict.label}</b></p>{review}</div>;
  // The server still links the profile to its old page.
  const fix=href=>href.replace('/needs.html#qalbi-profile','/requirements.html#qalbi-profile');
  return <details className="verdict is-missing">
    <summary className="verdict-head"><QIcon name="about" size={15}/><b>ينقصنا {countLabel(verdict.missing.length,'متطلب')}</b></summary>
    <ul className="verdict-missing">{verdict.missing.map(m=><li key={m.label}>{m.href?<a href={fix(m.href)}>{m.label}</a>:m.label}<small>{m.why}</small></li>)}</ul>
    {review}
  </details>;
}
function OppCard({id,source,kind,title,status,deadline,amount,next,primary,message,children,verdict,regionFit=null}) {
  const [open,setOpen]=useState(()=>location.hash===`#${id}`),detailsId=`${id}-details`;
  return <article id={id} className={`opp-card${open?' is-open':''}`}>
    <div className="opp-card-main">
      <p className="opp-source"><QIcon name={kind==='manual'?'follow':'cases'} size={15}/><span>{source}</span>{kind==='manual'&&<span className="opp-kind">واردة</span>}{kind==='service'&&<span className="opp-kind">خدمة</span>}</p>
      <h3 className="opp-title">{title}</h3>
      <div className="opp-chips">{status}{deadline}{regionFit?.out?<Chip tone="muted" title={regionFit.funderScope?`نطاق الجهة المسجل: ${regionFit.funderScope}`:`المناطق المعلنة: ${regionFit.region}`}>لا تشمل الرياض</Chip>:regionFit?.hint?<Chip tone="warn" title={`دورتها السابقة كانت لمناطق: ${regionFit.hint}`}>تحقق من المنطقة</Chip>:null}{amount&&<Chip tone="sand" title="قيمة الدعم كما وردت في المصدر">{/^\d+$/.test(amount)?formatNumber(amount):compactDisplay(amount,40)}</Chip>}</div>
      {next&&<p className="opp-next" title={next}><b>الخطوة القادمة:</b> {next}</p>}
      <VerdictLine verdict={verdict}/>
    </div>
    <div className="opp-card-actions">{primary}<button type="button" className="button opp-toggle" aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(value=>!value)}>{open?'إخفاء التفاصيل':'التفاصيل'}<Icon name="chevron" size={16}/></button></div>
    {message&&<p className="opp-message" role="status">{message}</p>}
    <div className="opp-details" id={detailsId} hidden={!open}>{children}</div>
  </article>;
}
function OpportunityCard({item,record,save,sourceState,documents=[],needs=[],onCreateTask,taskTracked,legacyRecord,verdict}) {
  const [status,setStatus]=useState(record?.status||'يحتاج تحقق'),[date,setDate]=useState(record?.date||''),[reference,setReference]=useState(record?.reference||''),[owner,setOwner]=useState(record?.owner||''),[windowStatus,setWindowStatus]=useState(record?.windowStatus||item.windowStatus||'يحتاج تحقق'),[windowVerifiedBy,setWindowVerifiedBy]=useState(record?.windowVerifiedBy||''),[dismissReason,setDismissReason]=useState(record?.dismissReason||''),[confirmWindowSource,setConfirmWindowSource]=useState(false),[teamDeadline,setTeamDeadline]=useState(record?.teamDeadline||''),[needId,setNeedId]=useState(record?.needId||legacyRecord?.needId||''),[busy,setBusy]=useState(false),[taskBusy,setTaskBusy]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>{setStatus(record?.status||'يحتاج تحقق');setDate(record?.date||'');setReference(record?.reference||'');setOwner(record?.owner||'');setWindowStatus(record?.windowStatus||item.windowStatus||'يحتاج تحقق');setWindowVerifiedBy(record?.windowVerifiedBy||'');setDismissReason(record?.dismissReason||'');setConfirmWindowSource(false);setNeedId(record?.needId||legacyRecord?.needId||'');},[record,item.windowStatus,legacyRecord?.needId]);
  const submit=async()=>{setBusy(true);setMessage('');try{await save(item.id,{status,date,reference,owner,needId,windowStatus,windowVerifiedBy,confirmWindowSource,teamDeadline,dismissReason});setConfirmWindowSource(false);setMessage(confirmWindowSource?'تم حفظ الطلب وتسجيل تحقق الفريق من نافذة التقديم':'تم حفظ مرحلة الطلب وربط المشروع؛ لم يتجدد تحقق نافذة التقديم');}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const createTask=async()=>{setTaskBusy(true);setMessage('');try{await onCreateTask(item,{owner:owner||linkedProject?.projectOwner||'',needId});setMessage('أضيفت مهمة التحقق إلى قائمة المتابعة');}catch(e){setMessage(e.message);}finally{setTaskBusy(false);}};
  const catalogOffer=String(item.confidence||'').includes('دليل خدمات ممكني القطاع');
  const freshWindowVerification=Boolean(!catalogOffer&&windowStatus!=='يحتاج تحقق'&&String(windowVerifiedBy||'').trim()&&isRecentTeamCheck(record?.windowVerifiedAt,30)),effectiveStatus=!catalogOffer&&/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')&&item.deadline<today()?'مغلق':catalogOffer?windowStatus:freshWindowVerification?windowStatus:effectiveWindowStatus(item),canOpenGrantApplication=Boolean(catalogOffer||effectiveStatus==='مفتوح');
  const linkedProject=needs.find(need=>need.id===needId)||null;
  const rawOpportunityDescription=String(item.excerpt||item.evidence||'');
  const opportunityDescription=cleanOpportunityText(rawOpportunityDescription,item.title,catalogOffer);
  const opportunitySummary=compactDisplay(opportunityDescription,260);
  const announcer=item.confirmedByFunder?'':item.announcedOn||'',fromAnnouncements=Boolean(item.announcedOn);
  const windowNote=catalogOffer?(item.officialProductUrl&&item.windowStatus==='مغلق'?'صفحة الخدمة الرسمية تعرض «مغلق»؛ تحقق الفريق يدويًا غير مسجل':'عرض خدمة، يلزم تأكيد التوفر والشروط من الجهة'):freshWindowVerification?`تحقق ${windowVerifiedBy} · ${formatDate(record.windowVerifiedAt)}`:[item.calendarUrl?'من تقويم المنح الرسمي':announcer?`من إعلان في ${announcer}، وليس من موقع الجهة`:`من الصفحة الرسمية: ${item.sourceName||'مصدر الجهة'}`,item.lastSeen?`قرأها الرصد ${formatDate(item.lastSeen)}`:'',sourceState?.error?'تعذر آخر تحديث للمصدر':''].filter(Boolean).join(' · ');
  const alert=catalogOffer?null:verificationAlert(item);
  const serviceStatusLabel=({'يحتاج تحقق':'تحقق من التوفر','تم التحقق':'تم التحقق من العرض','قيد التجهيز':'قيد التنسيق','تم التقديم':'تم طلب الخدمة','مقبول':'تمت الموافقة','مرفوض':'لم تتم الموافقة'})[status]||status;
  const savedStatus=record?.status||'يحتاج تحقق',sourceLink=item.opportunityUrl||item.sourceUrl||item.calendarUrl;
  const applyLabel=catalogOffer?(item.applicationUrl?.startsWith('mailto:')?'تواصل مع مقدم الخدمة':'صفحة الاستفادة'):isEmailApplicationLink(item.applicationUrl)?'بريد التقديم الرسمي':item.applicationLinkType==='portal'?'بوابة التقديم':'رابط التقديم';
  const primary=item.applicationUrl&&canOpenGrantApplication&&!['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(savedStatus)?<a className="button primary" href={item.applicationUrl} target="_blank" rel="noopener noreferrer">{applyLabel} <Icon name="external" size={15}/></a>:effectiveStatus!=='مغلق'&&sourceLink?<a className="button" href={sourceLink} target="_blank" rel="noopener noreferrer">راجع المصدر <Icon name="external" size={15}/></a>:null;
  const statusChip=catalogOffer?<Chip tone={status==='تم التحقق'||status==='مقبول'?'solid':status==='مرفوض'?'muted':'warn'} title="حالة الاستفادة من العرض">{serviceStatusLabel}</Chip>:<StatusChip windowState={effectiveStatus} stage={savedStatus}/>;
  const nextAction=record?.nextAction||legacyRecord?.nextAction||'';
  const links=<div className="q-link-list">
    {item.applicationUrl?(canOpenGrantApplication?<a className="inline-link" href={item.applicationUrl} target="_blank" rel="noopener noreferrer">{catalogOffer?(item.applicationUrl.startsWith('mailto:')?'تواصل مع مقدم الخدمة':'صفحة الاستفادة لدى الجهة'):isEmailApplicationLink(item.applicationUrl)?'بريد التقديم الرسمي':item.applicationLinkType==='portal'?'بوابة صندوق دعم الجمعيات':'رابط التقديم الرسمي'} <Icon name="external" size={14}/></a>:<Chip tone="warn">تحقق من المصدر الرسمي لتفعيل رابط التقديم</Chip>):<Chip tone="muted">{catalogOffer?'رابط مباشر لمقدم الخدمة غير مسجل':'رابط التقديم يحتاج مراجعة'}</Chip>}
    {item.officialProductUrl&&<a className="inline-link" href={item.officialProductUrl} target="_blank" rel="noopener noreferrer">صفحة الخدمة الرسمية وحالة التقديم <Icon name="external" size={14}/></a>}
    {item.opportunityUrl&&(fromAnnouncements||item.opportunityUrl!==item.sourceUrl)&&(!catalogOffer||item.opportunityUrl!==item.applicationUrl)?<a className="inline-link" href={item.opportunityUrl} target="_blank" rel="noopener noreferrer">{catalogOffer?'موقع مقدم الخدمة':fromAnnouncements?`الإعلان في ${item.announcedOn}`:'صفحة المنحة الرسمية'} <Icon name="external" size={14}/></a>:null}
    {(item.listings||[]).filter(listing=>listing.url&&listing.url!==item.opportunityUrl).map(listing=><a className="inline-link" key={listing.url} href={listing.url} target="_blank" rel="noopener noreferrer">منشور أيضًا في {listing.site}{item.sourceConflict&&listing.deadline?` (يغلق ${formatDate(listing.deadline)})`:''} <Icon name="external" size={14}/></a>)}
    {item.calendarUrl&&<a className="inline-link" href={item.calendarUrl} target="_blank" rel="noopener noreferrer">تقويم المنح الرسمي 2026 <Icon name="external" size={14}/></a>}
    {item.faqUrl&&<a className="inline-link" href={item.faqUrl} target="_blank" rel="noopener noreferrer">الأسئلة الشائعة الرسمية <Icon name="external" size={14}/></a>}
    {catalogOffer&&item.catalogListings?.length>1?<details className="catalog-source-list"><summary>مصادر الدليل ({item.catalogListings.length})</summary>{item.catalogListings.map((listing,index)=><a className="inline-link" key={`${listing.sourceUrl}-${index}`} href={listing.sourceUrl} target="_blank" rel="noopener noreferrer">صفحة الدليل {index+1} <Icon name="external" size={14}/></a>)}</details>:item.sourceUrl&&item.sourceUrl!==item.opportunityUrl?<a className="inline-link" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{catalogOffer?'المصدر في دليل المركز الوطني':fromAnnouncements?`الإعلان في ${item.announcedOn}`:'مصدر الرصد الرسمي'} <Icon name="external" size={14}/></a>:null}
  </div>;
  return <OppCard id={`auto-${item.id}`} kind={catalogOffer?'service':'auto'} source={catalogOffer?`${item.sourceName} · ${item.benefitType||'تحتاج تحققًا'}`:item.sourceName} title={item.title} status={statusChip} deadline={catalogOffer?null:<DeadlineChip value={item.deadline} note={item.deadlineNote}/>} regionFit={item.regionFit} amount={item.amount} next={nextAction} primary={primary} message={message} verdict={verdict}>
    <DetailSection title={catalogOffer?'حالة الاستفادة':'مسار الطلب'} icon="verified">
      {!catalogOffer&&<Journey label="مراحل طلب الجمعية" steps={applicationJourney({stage:savedStatus,windowNote:'',date:record?.date,closed:effectiveStatus==='مغلق'})}/>}
      <p className={`q-note${freshWindowVerification?' is-ok':''}`} role="status">{windowNote}</p>
      {alert&&<p className="q-note" title={alert.all}><b>{alert.label}:</b> {alert.reason}</p>}
      {sourceState?.manualOnly?<p className="q-note"><b>المصدر مخصص للمراجعة البشرية.</b> تحقق من الصفحة الرسمية قبل الاعتماد على حالة الفرصة أو موعدها.</p>:sourceState?.error&&<p className="q-note is-bad"><b>تعذر تحديث المصدر آليًا.</b> تحقق من صفحة الجهة قبل الاعتماد على حالة الفرصة أو موعدها.</p>}
      {!item.summary&&<details className="q-disclosure"><summary>{catalogOffer?'تحديث حالة الاستفادة':'تحديث حالة الطلب والنافذة'}</summary><div className="opportunity-track">{!catalogOffer&&<><label>حالة نافذة التقديم<select value={windowStatus} onChange={e=>setWindowStatus(e.target.value)}>{applicationWindowStatuses.map(x=><option key={x} value={x}>{windowStatusText(x)}</option>)}</select></label><label>تحقق بواسطة<input value={windowVerifiedBy} onChange={e=>setWindowVerifiedBy(e.target.value)} placeholder="اسم من راجع المصدر"/><small>افتح المصدر الرسمي. عند الدخول من لوحة قلبي يُسجَّل اسم حسابك تلقائيًا. يُطلب تجديد التحقق بعد ٧ أيام.</small></label><label className="verification-confirmation"><input type="checkbox" checked={confirmWindowSource} onChange={e=>setConfirmWindowSource(e.target.checked)}/> راجعت المصدر الرسمي الآن وأؤكد حالة النافذة</label></>}<label>{catalogOffer?'حالة الاستفادة':'مرحلة طلب الجمعية'}<select value={status} onChange={e=>setStatus(e.target.value)}>{[...opportunityStatuses,...(catalogOffer?[]:['لا يناسبنا'])].map(x=><option key={x} value={x}>{stageText(x)}</option>)}</select></label>{status==='لا يناسبنا'&&<label>سبب الاستبعاد (اختياري)<input value={dismissReason} onChange={e=>setDismissReason(e.target.value)} maxLength={300} placeholder="مثال: خارج نطاق المنطقة، أو لا تموّل العلاج"/></label>}<label>مسؤول المتابعة<input value={owner} onChange={e=>setOwner(e.target.value)} placeholder="اسم المسؤول"/></label>{!catalogOffer&&<><label>تاريخ التقديم<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>رقم الطلب من منصة الجهة<input value={reference} onChange={e=>setReference(e.target.value)} placeholder="من رسالة التأكيد أو صفحة الطلب"/></label>{['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(status)&&!reference.trim()&&<small className="form-hint reference-hint">رقم الطلب هو دليل التقديم المعتمد. سجّله من منصة الجهة، أو اكتب «بالبريد» إن كان التقديم بخطاب.</small>}<label>آخر موعد للتقديم (من المصدر)<input type="date" value={teamDeadline} onChange={e=>setTeamDeadline(e.target.value)}/><small>{item.deadline?`قرأ المرصد ${item.deadline}. التاريخ هنا يُعتمد للتذكير والتقويم.`:'لم يقرأ المرصد موعدًا. سجّله هنا ليصلك التذكير.'}</small></label></>}<Button variant="primary" disabled={busy||(!catalogOffer&&windowStatus!=='يحتاج تحقق'&&(!windowVerifiedBy.trim()||!confirmWindowSource))} onClick={submit}>{busy?'يحفظ…':'حفظ الحالة'}</Button></div></details>}
    </DetailSection>
    <DetailSection title="عن الفرصة" icon="about">
      {opportunitySummary&&<p className="q-text" title={opportunitySummary}>{opportunitySummary}</p>}
      {opportunityDescription.length>opportunitySummary.length&&<details className="q-disclosure"><summary>تفاصيل إضافية من المصدر</summary><p className="q-text">{opportunityDescription}</p></details>}
      <dl className="q-facts">
        {!catalogOffer&&<div><dt>الموعد</dt><dd>{!item.deadline&&item.deadlineNote?item.deadlineNote:deadlineMessage(item.deadline)}{item.sourceConflict?<small className="source-conflict">{item.sourceConflict}</small>:null}</dd></div>}
        <div><dt>{catalogOffer?'التكلفة أو قيمة العرض':'قيمة الدعم'}</dt><dd>{item.amount||'غير محددة في المصدر'}</dd></div>
        {item.publishedOn&&<div><dt>تاريخ النشر في المصدر</dt><dd>{formatDate(item.publishedOn)}</dd></div>}<div><dt>آخر تحديث للرصد</dt><dd>{formatDate(item.lastSeen||item.firstSeen)}</dd></div>
      </dl>
    </DetailSection>
    <DetailSection title="الصلة بقلبي" icon="impact">
      <div className="q-chip-row"><Chip tone="teal">{item.fitCategory||'تحتاج تقييمًا'}</Chip>{item.serviceCategory&&<Chip tone="sand">تصنيف المصدر: {item.serviceCategory}</Chip>}</div>
      <p className="q-muted">{item.fitReason||'تقييم مبدئي حسب مجال الدعم المسجل.'} ترشيح أولي لا يثبت الأهلية.</p>
      {item.regionFit?.out?<p className="q-note is-bad">{item.regionFit.funderScope?`نطاق الجهة المسجل لا يشمل الرياض: ${item.regionFit.funderScope}`:`المناطق المعلنة في الإعلان: ${item.regionFit.region}. لا تشمل الرياض.`}</p>:item.regionFit?.hint&&<p className="q-note">الإعلان الحالي لا يذكر المنطقة، ودورة الجهة السابقة كانت لمناطق: {item.regionFit.hint}. اسأل الجهة قبل تجهيز الطلب.</p>}
    </DetailSection>
    {!item.summary&&<DetailSection title={catalogOffer?'الاحتياج المرتبط':'المشروع المرتبط'} icon="clinic">
      <div className="opportunity-project-link"><label htmlFor={`project-link-${item.id}`}>{catalogOffer?'الاحتياج الذي قد يخدمه العرض':'المشروع المرتبط بالفرصة'}<select id={`project-link-${item.id}`} value={needId} onChange={event=>setNeedId(event.target.value)}><option value="">لم يحدد الفريق ارتباطًا بعد</option>{needs.map(need=><option key={need.id} value={need.id}>{need.name}</option>)}</select></label>
      {linkedProject&&<div className="linked-project-snapshot"><strong>{linkedProject.name}</strong><span>{linkedProject.projectSummary||'ملخص المشروع غير مسجل'}</span>{(hasAmount(linkedProject.requiredAmount)||hasAmount(linkedProject.availableAmount))&&<small>المطلوب {hasRequiredAmountEvidence(linkedProject)?`${Number(linkedProject.requiredAmount).toLocaleString('en-US', {numberingSystem:'latn'})} ${linkedProject.unit||'ريال'}`:'غير موثق'} · المتوفر {hasAvailableAmountEvidence(linkedProject)?`${Number(linkedProject.availableAmount).toLocaleString('en-US', {numberingSystem:'latn'})} ${linkedProject.unit||'ريال'}`:'غير موثق'}</small>}<a href="/needs.html">فتح ملف المشروع <Icon name="arrow" size={12}/></a></div>}
      {needs.length===0&&<a className="inline-link" href="/needs.html">أضف مشروع قلبي أولًا <Icon name="arrow" size={13}/></a>}
      <Button type="button" variant="secondary" disabled={busy} onClick={submit}>{busy?'يحفظ…':catalogOffer?'حفظ ربط الاحتياج':'حفظ ربط المشروع'}</Button>
      <small>{catalogOffer?'الربط لا يؤكد توفر الخدمة أو أنها مجانية أو أنها تغطي الفجوة المالية.':'الربط قرار داخلي؛ لا يثبت أهلية الفرصة ولا يعتمد مبلغًا غير موثق.'}</small></div>
    </DetailSection>}
    <DetailSection title={catalogOffer?'كيف نستفيد؟':'التقديم'} icon="share">
      {catalogOffer?<ServiceUseGuide item={item}/>:<ApplicationGuide windowStatus={effectiveStatus} deadline={item.deadline} method={item.applicationMethod} applicationUrl={item.applicationUrl} applicationLinkType={item.applicationLinkType} sourceUrl={item.opportunityUrl||item.sourceUrl||item.calendarUrl} requirements={item.requirements} eligibility={item.eligibility} amount={item.amount} relatedNeed={linkedProject?.name||legacyRecord?.needName||''} relatedProject={linkedProject} documents={documents} trackingHref={`/opportunities.html#auto-${item.id}`} windowNote={windowNote} showWindowStatus={false} showSourceLink={false} showApplicationLink={false}/>}
      {!catalogOffer&&!item.summary&&<><PackageHelper kind="auto" id={item.id}/><EmailSubmitButton kind="auto" id={item.id} applicationUrl={item.applicationUrl} stage={status}/></>}
    </DetailSection>
    <DetailSection title="الروابط" icon="home">{links}</DetailSection>
    <DetailSection title="المتابعة" icon="follow">
      {legacyRecord?.nextAction&&<p className="q-text"><b>خطوة المتابعة المسجلة:</b> {legacyRecord.nextAction}{legacyRecord.nextFollowup?` · ${formatDate(legacyRecord.nextFollowup)}`:''}</p>}
      {legacyRecord?.notes&&<details className="q-disclosure"><summary>ملاحظات متابعة محفوظة</summary><p className="q-text">{legacyRecord.notes}</p></details>}
      <div className="q-action-row">
        {catalogOffer&&(taskTracked?<a className="inline-link" href="/tasks.html">متابعة الخدمة مسجلة <Icon name="arrow" size={14}/></a>:<Button type="button" onClick={createTask} disabled={taskBusy}>{taskBusy?'جارٍ إنشاء المهمة…':'تسجيل مهمة تحقق من العرض'}</Button>)}
        {!catalogOffer&&effectiveStatus!=='مغلق'&&(taskTracked?<a className="inline-link" href="/tasks.html">متابعة مسجلة <Icon name="arrow" size={14}/></a>:<Button type="button" onClick={createTask} disabled={taskBusy}>{taskBusy?'جارٍ إنشاء المهمة…':effectiveStatus==='مفتوح'?'إنشاء مهمة تجهيز الطلب':effectiveStatus==='موسمي'?'إنشاء مهمة متابعة الدورة':'إنشاء مهمة تحقق'}</Button>)}
        {catalogOffer||effectiveStatus!=='مغلق'?null:<span className="q-muted">النافذة مغلقة؛ لا حاجة لمهمة جديدة.</span>}
      </div>
    </DetailSection>
  </OppCard>;
}
const manualOpportunityStatuses=['مرصودة','يحتاج تحقق','تم التحقق','قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض','مغلقة'];
// Sends the application email from the association's mailbox on the order of a named
// authorised person, after review. Shown only when the recorded channel is email.
function EmailSubmitButton({kind,id,applicationUrl,stage}) {
  const [open,setOpen]=useState(false),[pkg,setPkg]=useState(null),[config,setConfig]=useState(null),[subject,setSubject]=useState(''),[body,setBody]=useState(''),[authorizedBy,setAuthorizedBy]=useState(''),[declaration,setDeclaration]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(null);
  if(!/^mailto:/i.test(String(applicationUrl||''))||stage==='تم التقديم')return null;
  const start=async()=>{setOpen(true);setError('');setDone(null);setDeclaration(false);try{const [p,c]=await Promise.all([api(`/api/submission-package/${kind}/${encodeURIComponent(id)}`),api('/api/submissions/config')]);setPkg(p);setConfig(c);setSubject(p.emailDraft?.subject||'');setBody(p.emailDraft?.body||'');}catch(e){setError(e.message);}};
  const send=async()=>{setBusy(true);setError('');try{const result=await api(`/api/submissions/${kind}/${encodeURIComponent(id)}/email`,{method:'POST',body:JSON.stringify({confirm:true,declaration,authorizedBy,subject,body})});setDone(result);}catch(e){setError(e.message);}finally{setBusy(false);}};
  const blocked=!pkg||pkg.blockers.length>0||!config?.email?.enabled;
  const fallback=pkg?.emailDraft?`mailto:${pkg.emailDraft.to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body).slice(0,1800)}`:'';
  return <><Button type="button" variant="primary" onClick={start}>إرسال الطلب بالبريد</Button>{open&&<Modal title="إرسال الطلب بالبريد" onClose={()=>{setOpen(false);if(done)location.reload();}}>
    {!pkg&&!error&&<p className="empty-state">يجهّز الطلب…</p>}
    {done?<div className="notice green" role="status"><strong>أُرسل الطلب</strong> إلى {done.to} في {formatDate(done.sentAt)} بأمر {done.authorizedBy}. سُجّلت المرحلة «تم التقديم» تلقائيًا.</div>:pkg&&<div className="form-grid">
      {pkg.blockers.length>0&&<div className="notice red" style={{gridColumn:'1/-1'}}><strong>لا يمكن الإرسال الآن:</strong> {pkg.blockers.join(' ')}</div>}
      {!config?.email?.enabled&&<div className="notice" style={{gridColumn:'1/-1'}}>الإرسال من النظام غير مهيأ بعد (بريد الجمعية غير مضبوط على الخادم). يمكنك فتح الرسالة في برنامج بريدك: <a className="inline-link" href={fallback}>فتح في البريد</a></div>}
      <FormField label={`إلى${config?.email?.from?` (يُرسل من ${config.email.from})`:''}`}><input value={pkg.emailDraft?.to||''} readOnly/></FormField>
      <FormField label="الموضوع"><input value={subject} onChange={e=>setSubject(e.target.value)}/></FormField>
      <FormField label="نص الرسالة (راجعه واستكمل ما بين الأقواس)"><textarea rows="12" value={body} onChange={e=>setBody(e.target.value)}/></FormField>
      {pkg.attachments.length>0&&<p className="form-error" style={{color:'var(--muted)'}}>الوثائق تُذكر في الرسالة بأسمائها؛ أضف روابطها المتاحة للجهة إن طلبت ذلك: {pkg.attachments.map(item=>item.displayName).join('، ')}</p>}
      <FormField label="اسم المفوّض الذي يأمر بالإرسال"><input value={authorizedBy} onChange={e=>setAuthorizedBy(e.target.value)} placeholder="الاسم الكامل"/></FormField>
      <label className="form-field" style={{gridColumn:'1/-1'}}><span><input type="checkbox" checked={declaration} onChange={e=>setDeclaration(e.target.checked)}/> راجعت الرسالة وأوافق على إرسالها الآن باسم جمعية قلبي.</span></label>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><Button type="button" onClick={()=>setOpen(false)}>إلغاء</Button><Button type="button" variant="primary" disabled={busy||blocked||!declaration||!authorizedBy.trim()} onClick={send}>{busy?'يُرسل…':'إرسال الآن'}</Button></div>
    </div>}
    {!pkg&&error&&<p className="form-error" role="alert">{error}</p>}
  </Modal>}</>;
}
function ManualOpportunityCard({item,needName,onEdit,onDelete,onChangeStatus,onAddTask,documents=[],taskTracked=false,verdict}) {
  const [status,setStatus]=useState(item.status||'مرصودة'),[windowStatus,setWindowStatus]=useState(item.windowStatus||'يحتاج تحقق'),[windowVerifiedBy,setWindowVerifiedBy]=useState(item.windowVerifiedBy||''),[busy,setBusy]=useState(false),[taskBusy,setTaskBusy]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>{setStatus(item.status||'مرصودة');setWindowStatus(item.windowStatus||'يحتاج تحقق');setWindowVerifiedBy(item.windowVerifiedBy||'');},[item.status,item.windowStatus,item.windowVerifiedBy]);
  const update=async()=>{setBusy(true);setMessage('');try{await onChangeStatus(item,{...item,status});setMessage('تم تحديث المسار');}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const updateWindow=async()=>{setBusy(true);setMessage('');try{await onChangeStatus(item,{...item,windowStatus,windowVerifiedBy,confirmWindowSource:true});setMessage(windowStatus==='يحتاج تحقق'?'أزيل اعتماد النافذة؛ يلزم مراجعتها مجددًا.':'تم حفظ الحالة بعد مراجعة المصدر؛ صلاحية التحقق ٧ أيام.');}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const addTask=async()=>{setTaskBusy(true);setMessage('');try{await onAddTask(item);setMessage('أضيفت المهمة إلى قائمة المتابعة');}catch(e){setMessage(e.message);}finally{setTaskBusy(false);}};
  const sourceVerified=Boolean(item.windowVerifiedBy&&item.windowStatus!=='يحتاج تحقق'&&isRecentTeamCheck(item.windowVerifiedAt,30)),effectiveStatus=effectiveWindowStatus(item),verificationNote=sourceVerified?`تحقق ${item.windowVerifiedBy} · ${formatDate(item.windowVerifiedAt)}`:item.windowVerifiedAt?`آخر تحقق للفريق ${formatDate(item.windowVerifiedAt)}`:`سجّلها الفريق${item.sourceName?` من ${item.sourceName}`:''}${item.createdAt?` · ${formatDate(item.createdAt)}`:''}`,canOpenApplication=Boolean(effectiveStatus==='مفتوح'&&item.applicationUrl);
  const sourceLink=item.opportunityUrl||item.sourceUrl;
  const primary=canOpenApplication&&!['تم التقديم','قيد المراجعة','مقبول','مرفوض','مغلقة'].includes(item.status)?<a className="button primary" href={item.applicationUrl} target="_blank" rel="noopener noreferrer">رابط التقديم <Icon name="external" size={15}/></a>:effectiveStatus!=='مغلق'&&item.status!=='مغلقة'&&sourceLink?<a className="button" href={sourceLink} target="_blank" rel="noopener noreferrer">راجع المصدر <Icon name="external" size={15}/></a>:null;
  return <OppCard verdict={verdict} id={`manual-${item.id}`} kind="manual" source={item.sourceName||'مصدر غير محدد'} title={item.title} status={<StatusChip windowState={effectiveStatus} stage={item.status||'مرصودة'}/>} deadline={<DeadlineChip value={item.deadline}/>} amount={item.amount} next={item.nextAction?`${item.nextAction}${item.nextFollowup?` · ${formatDate(item.nextFollowup)}`:''}`:''} primary={primary} message={message}>
    <DetailSection title="مسار الطلب" icon="verified">
      <Journey label="مراحل طلب الجمعية" steps={applicationJourney({stage:item.status||'مرصودة',windowNote:'',date:'',closed:effectiveStatus==='مغلق'})}/>
      <p className={`q-note${sourceVerified?' is-ok':''}`} role="status">{verificationNote}</p>
      <details className="q-disclosure manual-window-verification"><summary>{sourceVerified?'تحديث تحقق نافذة التقديم':item.windowVerifiedAt?'تجديد تحقق نافذة التقديم':'تحقق نافذة التقديم من المصدر الرسمي'}</summary><div className="opportunity-track"><label>حالة نافذة التقديم<select value={windowStatus} onChange={e=>{setWindowStatus(e.target.value);if(e.target.value==='يحتاج تحقق')setWindowVerifiedBy('');}}>{applicationWindowStatuses.map(value=><option key={value} value={value}>{windowStatusText(value)}</option>)}</select></label><label>اسم من راجع المصدر<input value={windowVerifiedBy} onChange={e=>setWindowVerifiedBy(e.target.value)} placeholder="اسم موظف الجمعية"/><small>افتح رابط الإعلان أو المصدر قبل توثيق الحالة؛ صلاحية التحقق ٧ أيام.</small></label><Button variant="primary" disabled={busy||(windowStatus!=='يحتاج تحقق'&&(!windowVerifiedBy.trim()||!(item.opportunityUrl||item.sourceUrl)))} onClick={updateWindow}>{busy?'يحفظ…':'حفظ التحقق'}</Button></div></details>
      <div className="manual-opportunity-actions"><label>مرحلة المتابعة<select value={status} onChange={e=>setStatus(e.target.value)}>{manualOpportunityStatuses.map(s=><option key={s} value={s}>{stageText(s)}</option>)}</select></label><Button variant="secondary" disabled={busy||status===item.status||(status==='تم التحقق'&&!sourceVerified)} onClick={update}>{busy?'يحفظ…':'تحديث المرحلة'}</Button></div>
      {status==='تم التحقق'&&!sourceVerified&&<p className="q-note" role="status">لاعتماد «تم التحقق» سجّل أولًا تحقق نافذة التقديم من المصدر الرسمي أعلاه.</p>}
    </DetailSection>
    <DetailSection title="عن الفرصة" icon="about">
      <dl className="q-facts">
        <div><dt>الموعد</dt><dd>{deadlineMessage(item.deadline)}</dd></div>
        <div><dt>قيمة الدعم</dt><dd>{item.amount||'غير محددة'}</dd></div>
        {item.owner&&<div><dt>المسؤول</dt><dd>{item.owner}</dd></div>}
      </dl>
      {(item.category||needName)&&<div className="q-chip-row">{item.category&&<Chip tone="teal">{item.category}</Chip>}{needName&&<Chip tone="sand" qicon="clinic">يغطي احتياج: {needName}</Chip>}</div>}
      {item.notes&&<details className="q-disclosure"><summary>ملاحظات</summary><p className="q-text">{item.notes}</p></details>}
    </DetailSection>
    <DetailSection title="المشروع المرتبط" icon="clinic">
      <p className="q-muted">{needName?`مرتبطة بـ «${needName}». غيّر الربط من «تعديل».`:'لا يوجد مشروع مرتبط؛ اربطها من «تعديل».'} الربط قرار داخلي لا يثبت الأهلية.</p>
    </DetailSection>
    <DetailSection title="التقديم" icon="share">
      <ApplicationGuide windowStatus={effectiveStatus} deadline={item.deadline} method={item.applicationMethod} applicationUrl={item.applicationUrl} formUrl={item.formUrl} sourceUrl={item.opportunityUrl||item.sourceUrl} requirements={item.requirements} eligibility={item.eligibility} amount={item.amount} documents={documents} trackingHref={`/opportunities.html#manual-${item.id}`} showApplicationLink={false}/>
      <PackageHelper kind="manual" id={item.id}/><EmailSubmitButton kind="manual" id={item.id} applicationUrl={item.applicationUrl} stage={item.status}/>
    </DetailSection>
    <DetailSection title="الروابط" icon="home">
      <div className="q-link-list">{!item.applicationUrl?<Chip tone="muted">رابط التقديم غير مسجل</Chip>:canOpenApplication?<a className="inline-link" href={item.applicationUrl} target="_blank" rel="noopener noreferrer">رابط التقديم <Icon name="external" size={14}/></a>:<Chip tone="warn">تحقق من نافذة التقديم قبل فتح الرابط</Chip>}{item.opportunityUrl?<a className="inline-link" href={item.opportunityUrl} target="_blank" rel="noopener noreferrer">الإعلان <Icon name="external" size={14}/></a>:null}{item.sourceUrl?<a className="inline-link" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">المصدر <Icon name="external" size={14}/></a>:<Chip tone="muted">رابط المصدر غير مسجل</Chip>}</div>
    </DetailSection>
    <DetailSection title="المتابعة" icon="follow">
      <div className="q-action-row"><Button onClick={()=>onEdit(item)}>تعديل</Button>{taskTracked?<a className="inline-link" href="/tasks.html">متابعة مسجلة <Icon name="arrow" size={13}/></a>:<Button disabled={taskBusy} onClick={addTask}>{taskBusy?'تُضاف…':'إضافة مهمة'}</Button>}<RowMenu><Button variant="danger" onClick={()=>onDelete(item)}>حذف</Button></RowMenu></div>
    </DetailSection>
  </OppCard>;
}
/**
 * Whether the automatic check really works: a non-manual source succeeded in the last 72 hours (lib/funder-check.js
 * monitorHealth, the same rule the server uses). null while loading.
 */
function useMonitorHealth(){
  const [health,setHealth]=useState(null);
  useEffect(()=>{let active=true;api('/api/monitor/status').then(status=>{if(!active)return;const now=Date.now(),sources=(status.sources||[]).filter(s=>!s.manualOnly),recent=sources.filter(s=>s.lastSuccessAt&&now-Date.parse(s.lastSuccessAt)<=72*3600*1000);setHealth({working:recent.length>0,succeeded:recent.length,total:sources.length,running:Boolean(status.running),lastRunAt:status.lastRunAt||null});}).catch(()=>{if(active)setHealth({working:false,succeeded:0,total:0,error:true});});return()=>{active=false;};},[]);
  return health;
}
function Opportunities(props) {
  const health=useMonitorHealth();
  if(!health)return <Skeleton kind="list"/>;
  // The page is never hidden. When the automatic check has not succeeded recently, a notice says so above the list.
  if(health.working)return <OpportunitiesLive {...props}/>;
  return <><Notice tone="amber"><strong>لم ينجح فحص أي مصدر آلي خلال آخر ٧٢ ساعة</strong> ({formatNumber(health.succeeded)} من {formatNumber(health.total)} مصدرًا). الفرص أدناه من آخر فحص ناجح. <a href="/sources.html">حالة المصادر</a></Notice><OpportunitiesLive {...props}/></>;
}
function OpportunitiesLive({workspace,reloadWorkspace,mutate}) {
  const [items,setItems]=useState([]),[status,setStatus]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[sourceTaskBusy,setSourceTaskBusy]=useState(''),[sourceReviewModal,setSourceReviewModal]=useState(null),[sourceReviewDate,setSourceReviewDate]=useState(''),[sourceReviewError,setSourceReviewError]=useState(''),[sourceReviewBusy,setSourceReviewBusy]=useState(false),[error,setError]=useState(''),[manualModal,setManualModal]=useState(()=>{const params=new URLSearchParams(location.search);return params.get('add')==='manual'?{status:'مرصودة',sourceName:params.get('sourceName')||'',sourceUrl:params.get('sourceUrl')||'',opportunityUrl:''}:null;}),[manualError,setManualError]=useState(''),[query,setQuery]=useState(''),[segment,setSegment]=useState(()=>location.hash==='#manual-opportunities'?'manual':'all'),[filtersOpen,setFiltersOpen]=useState(false),[manualStatus,setManualStatus]=useState(''),[windowFilter,setWindowFilter]=useState(()=>new URLSearchParams(location.search).get('window')||''),[autoKind,setAutoKind]=useState(()=>new URLSearchParams(location.search).get('kind')||'grants'),[autoFit,setAutoFit]=useState(''),[page,setPage]=useState(0),[deepLinkId]=useState(()=>location.hash.startsWith('#auto-')||location.hash.startsWith('#manual-')?location.hash.slice(1):'');
  const [verdicts,setVerdicts]=useState(null);
  const [showDismissed,setShowDismissed]=useState(()=>location.hash==='#dismissed');
  const [sourceDeepLinkId,setSourceDeepLinkId]=useState(()=>new URLSearchParams(location.search).get('source')||'');
  const refresh=async(silent=false)=>{if(!silent)setLoading(true);try{const [op,st,vd]=await Promise.all([api('/api/opportunities'),api('/api/monitor/status'),api('/api/verdicts').catch(()=>null)]);setItems(op);setStatus(st);setVerdicts(vd);setError('');}catch(e){setError(e.message);}finally{if(!silent)setLoading(false);}};
  useEffect(()=>{refresh();},[]);
  useEffect(()=>{if(location.hash==='#monitor-sources'){const target=document.getElementById('monitor-sources');if(target){target.open=true;target.scrollIntoView({behavior:'smooth',block:'start'});}}},[]);
  useEffect(()=>{if(!sourceDeepLinkId||!status?.sources)return;const source=status.sources.find(item=>item.id===sourceDeepLinkId);if(!source)return;const target=document.getElementById('monitor-sources');if(target){target.open=true;target.scrollIntoView({behavior:'smooth',block:'start'});}if(source.manualOnly||source.error)openSourceReview(source);setSourceDeepLinkId('');history.replaceState(null,'',`${location.pathname}#monitor-sources`);},[sourceDeepLinkId,status]);
  useEffect(()=>{if(location.hash==='#manual-opportunities'){setTimeout(()=>document.getElementById('manual-opportunities')?.scrollIntoView({behavior:'smooth',block:'start'}),180);}},[]);
  useEffect(()=>{if(!location.hash.startsWith('#auto-')&&!location.hash.startsWith('#manual-'))return;const timer=setTimeout(()=>document.getElementById(location.hash.slice(1))?.scrollIntoView({behavior:'smooth',block:'start'}),180);return()=>clearTimeout(timer);},[items,workspace.manualOpportunities]);
  useEffect(()=>{if(!status?.running)return;let active=true;const poll=async()=>{try{const [op,st]=await Promise.all([api('/api/opportunities',{fresh:true}),api('/api/monitor/status',{fresh:true})]);if(active){setItems(op);setStatus(st);setError('');}}catch(e){if(active)setError(e.message);}};const timer=setInterval(poll,2500);return()=>{active=false;clearInterval(timer);};},[status?.running]);
  const scan=async()=>{setBusy(true);try{await api('/api/monitor/refresh',{method:'POST'});setStatus(v=>({...v,running:true,scanScope:'all'}));}catch(e){setError(e.message);}finally{setBusy(false);}};
  const failedSources=(status?.sources||[]).filter(source=>source.error&&!source.manualOnly);
  const createSourceTask=async source=>{if(hasOpenMonitorSourceTask(workspace.tasks||[],source.id))return;setSourceTaskBusy(source.id);setError('');try{const dueDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+86400000);await mutate('/api/tasks','POST',{title:`تحقق يدوي من مصدر الرصد: ${source.name}`.slice(0,180),relatedType:'مصدر رصد',relatedId:source.id,dueDate,owner:'',status:'جديدة',notes:`تعذر الفحص الآلي (${source.error}). راجع الصفحة الرسمية يدويًا، ثم حدّث نتيجة التحقق أو رابط الرصد.\n${source.url}`});await reloadWorkspace();}catch(e){setError(e.message);}finally{setSourceTaskBusy('');}};
  const saveSourceReview=async event=>{event.preventDefault();setSourceReviewError('');setSourceReviewBusy(true);const body=Object.fromEntries(new FormData(event.currentTarget).entries());try{await api(`/api/source-reviews/${encodeURIComponent(sourceReviewModal.id)}`,{method:'PUT',body:JSON.stringify(body)});await Promise.all([refresh(true),reloadWorkspace()]);setSourceReviewModal(null);}catch(e){setSourceReviewError(e.message);}finally{setSourceReviewBusy(false);}};
  const scanCompleted=(status?.succeeded||0)+(status?.failed||0),scanTotal=status?.totalSources||status?.scanned||status?.sources?.length||0;
  const scanProgress=scanTotal?Math.min(100,Math.round(scanCompleted/scanTotal*100)):0;
  const nextManualReviewDate=result=>{const days=result==='لا يوجد تحديث'?30:result==='متابعة مع الجهة'?7:3;return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+days*86400000);};
  const openSourceReview=source=>{const result=source.review?.result||'لا يوجد تحديث',savedDate=source.review?.nextReviewDate;setSourceReviewDate(savedDate&&savedDate>=today()?savedDate:nextManualReviewDate(result));setSourceReviewModal({id:source.id,name:source.name,result,review:source.review});setSourceReviewError('');};
  const retryFailed=async()=>{const sourceIds=failedSources.map(source=>source.id);if(!sourceIds.length)return;setBusy(true);setError('');try{await api('/api/monitor/refresh',{method:'POST',body:JSON.stringify({sourceIds})});setStatus(v=>({...v,running:true,scanned:sourceIds.length,succeeded:0,failed:0,discovered:0,scanScope:'selected'}));}catch(e){setError(e.message);}finally{setBusy(false);}};
  const save=async(id,record)=>{await api(`/api/opportunity-applications/${id}`,{method:'PUT',body:JSON.stringify(record)});await reloadWorkspace();};
  const createOpportunityTask=async(item,tracking={})=>{const relatedId=String(item.id||'');const exists=(workspace.tasks||[]).some(task=>task.relatedType==='فرصة مرصودة'&&task.relatedId===relatedId&&task.status!=='مكتملة');if(exists)return;const service=isCatalogOffer(item),status=effectiveWindowStatus(item),tomorrow=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+86400000),dueDate=!service&&status==='مفتوح'&&/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')&&item.deadline>=today()?item.deadline:tomorrow;const source=item.sourceUrl||item.calendarUrl||item.opportunityUrl||'',linkedNeed=(workspace.needs||[]).find(need=>String(need.id)===String(tracking.needId)),owner=tracking.owner||linkedNeed?.projectOwner||'';const action=service?'تحقق من استمرار عرض الخدمة، ومدى ملاءمته لاحتياج الجمعية، وشروط الاستفادة والتكلفة مع مقدم الخدمة.':status==='مفتوح'?'راجع شروط الدعوة وجهّز الطلب وتأكد من الموعد الدقيق.':status==='موسمي'?'تحقق من موعد فتح الدورة القادمة وشروطها.':'تحقق من أهلية قلبي وحالة نافذة التقديم والموعد من المصدر الرسمي.';const taskTitle=service?'تحقق من الاستفادة من العرض':status==='مفتوح'?'جهّز طلب الفرصة':status==='موسمي'?'تابع دورة الفرصة':'تحقق من الفرصة';await mutate('/api/tasks','POST',{title:`${taskTitle}: ${item.title}`.slice(0,180),relatedType:'فرصة مرصودة',relatedId,dueDate,owner,status:'جديدة',notes:`${action}\n${linkedNeed?`احتياج قلبي المرتبط: ${linkedNeed.name}`:'لا يوجد احتياج مرتبط مسجل.'}\nاسم الفرصة: ${item.title}\nالمصدر الرسمي: ${source}\nتفاصيل العرض: ${item.opportunityUrl||'غير مسجلة'}\n${service?'رابط التواصل أو الاستفادة':'رابط التقديم المباشر'}: ${item.applicationUrl||'غير مسجل'}`});await reloadWorkspace();};
  const manual=workspace.manualOpportunities||[];
  const saveManual=async e=>{e.preventDefault();setManualError('');const form=e.currentTarget,body=Object.fromEntries(new FormData(form).entries()),id=body.id;delete body.id;if(manualModal.quick){if(body.openingDate>body.deadline){setManualError('تاريخ الإغلاق قبل تاريخ الفتح.');return;}Object.assign(body,{title:`${body.sourceName}: استقبال طلبات المنح · تغلق ${body.deadline}`,applicationMethod:'راجع رابط الإعلان، ثم تحقق من موقع الجهة أو بوابتها.',status:'مرصودة',windowStatus:'يحتاج تحقق'});}try{await api(id?`/api/manual-opportunities/${id}`:'/api/manual-opportunities',{method:id?'PUT':'POST',body:JSON.stringify(body)});await reloadWorkspace();setManualModal(null);}catch(e){setManualError(e.message);}};
  const deleteManual=async item=>{if(!confirm(`حذف فرصة «${item.title}»؟`))return;try{await api(`/api/manual-opportunities/${item.id}`,{method:'DELETE'});await reloadWorkspace();}catch(e){alert(e.message);}};
  const changeManual=async(item,body)=>{const saved=await api(`/api/manual-opportunities/${item.id}`,{method:'PUT',body:JSON.stringify(body)});await reloadWorkspace();return saved;};
  const addTask=async item=>{await api('/api/tasks',{method:'POST',body:JSON.stringify({title:`متابعة فرصة: ${item.title}`.slice(0,180),relatedType:'فرصة',relatedId:item.id,dueDate:item.nextFollowup||item.deadline||'',owner:item.owner||'',status:'جديدة',notes:item.nextAction||item.notes||''})});await reloadWorkspace();};

  // The state the source gives (or the team recorded) is the state shown and counted; no approval is waited for.
  const windowOf=item=>windowStatusLabel(effectiveWindowStatus(item));
  const inWindow=item=>!windowFilter||windowOf(item)===windowFilter;
  // Automatic items: search, kind, relevance and window. The stage filter belongs to incoming (manual) items.
  // Review item 36: opportunities the team marked «لا يناسبنا» leave the list (counted in the note below), and a new scan does not bring them back.
  const dismissedAuto=items.filter(item=>workspace.opportunityApplications?.[item.id]?.status==='لا يناسبنا');
  const queriedAutomaticItems=items.filter(item=>(showDismissed?workspace.opportunityApplications?.[item.id]?.status==='لا يناسبنا':workspace.opportunityApplications?.[item.id]?.status!=='لا يناسبنا')&&(!query||textSearch(item,query)));
  const typedAutomaticItems=queriedAutomaticItems.filter(item=>!autoKind||(autoKind==='services'?isCatalogOffer(item):!isCatalogOffer(item)));
  const fitCategories=[...new Set(typedAutomaticItems.map(item=>item.fitCategory).filter(Boolean))].sort((a,b)=>Math.min(...typedAutomaticItems.filter(i=>i.fitCategory===a).map(i=>i.fitPriority||99))-Math.min(...typedAutomaticItems.filter(i=>i.fitCategory===b).map(i=>i.fitPriority||99)));
  const autoMatches=manualStatus?[]:typedAutomaticItems.filter(item=>inWindow(item)&&(!autoFit||item.fitCategory===autoFit));
  const manualMatchFor=item=>item.opportunityUrl?manual.find(record=>canonicalOpportunityUrl(record.opportunityUrl)===canonicalOpportunityUrl(item.opportunityUrl)):null;
  const automaticOpportunityUrls=new Set(items.map(item=>canonicalOpportunityUrl(item.opportunityUrl)).filter(Boolean));
  const manualDisplayRecords=manual.filter(item=>!item.opportunityUrl||!automaticOpportunityUrls.has(canonicalOpportunityUrl(item.opportunityUrl)));
  const manualMatches=autoKind==='services'||autoFit?[]:manualDisplayRecords.filter(item=>(!query||textSearch(item,query))&&(!manualStatus||item.status===manualStatus)&&inWindow(item));
  // No opportunity at all yet: the empty state alone, without tabs, search and filters that have nothing to act on.
  const noneYet=!loading&&!items.length&&!manualDisplayRecords.length;
  const combined=[...(segment==='auto'?[]:manualMatches.map(item=>({kind:'manual',item,state:windowOf(item)}))),...(segment==='manual'?[]:autoMatches.map(item=>({kind:'auto',item,state:windowOf(item)})))].sort(compareOpportunities);
  const pageSize=20,pageCount=Math.max(1,Math.ceil(combined.length/pageSize));
  const visible=combined.slice(page*pageSize,(page+1)*pageSize);
  useEffect(()=>setPage(current=>Math.min(current,pageCount-1)),[pageCount]);
  useEffect(()=>{if(!deepLinkId)return;const index=combined.findIndex(entry=>`${entry.kind}-${entry.item.id}`===deepLinkId);if(index>=0)setPage(Math.floor(index/pageSize));},[deepLinkId,items,manual.length,query,windowFilter,autoKind,autoFit,manualStatus,segment]);
  const fundingItems=items.filter(item=>!isCatalogOffer(item));
  const activeManualFunding=manualDisplayRecords.filter(item=>!['مقبول','مرفوض','مغلقة'].includes(item.status));
  const trackedFundingItems=[...fundingItems,...activeManualFunding];
  const openFundingCount=trackedFundingItems.filter(item=>windowOf(item)==='مفتوح').length;
  const seasonalFundingCount=trackedFundingItems.filter(item=>windowOf(item)==='موسمي').length;
  const closedFundingCount=trackedFundingItems.filter(item=>windowOf(item)==='مغلق').length;
  const undatedFundingCount=trackedFundingItems.length-openFundingCount-seasonalFundingCount-closedFundingCount;
  const todayDate=today(),deadlineHorizon=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+30*86400000);
  const suitableOpenCount=trackedFundingItems.filter(item=>windowOf(item)==='مفتوح'&&suitability(item)<2).length;
  const closingSoonCount=trackedFundingItems.filter(item=>windowOf(item)==='مفتوح'&&/^20\d{2}-\d{2}-\d{2}$/.test(item.deadline||'')&&item.deadline>=todayDate&&item.deadline<=deadlineHorizon).length;
  const sourceTotal=status?.totalSources||status?.scanned||status?.sources?.filter(source=>!source.manualOnly).length||0;
  const scanNote=status?.lastRunAt?`${status?.scanScope==='selected'?'آخر فحص جزئي':'آخر فحص كامل'} · ${formatDate(status.lastRunAt)}${status?.failed?` · تعذر ${status.failed}`:' · الإعلانات كل ساعتين نهارًا، والفحص الكامل كل ليلة'}`:'لم يكتمل الفحص الأول';
  const activeFilterCount=[windowFilter,manualStatus,autoFit,autoKind!=='grants'?autoKind||'all':''].filter(Boolean).length;
  const resetPage=()=>setPage(0);
  const showWindow=value=>{setWindowFilter(current=>current===value?'':value);setAutoKind('grants');setManualStatus('');setAutoFit('');setSegment('all');setPage(0);setTimeout(()=>document.getElementById('opp-list')?.scrollIntoView({behavior:'smooth',block:'start'}),60);};
  const renderAuto=item=>{const legacy=manualMatchFor(item),legacyRecord=legacy?{...legacy,needName:workspace.needs?.find(need=>need.id===legacy.needId)?.name||'',needId:legacy.needId||''}:null,record=workspace.opportunityApplications?.[item.id]||(legacy?{status:opportunityStatuses.includes(legacy.status)?legacy.status:'يحتاج تحقق',owner:legacy.owner||'',needId:legacy.needId||'',date:'',reference:'',windowStatus:'يحتاج تحقق',windowVerifiedBy:''}:null),displayItem=legacy?{...item,deadline:item.deadline||legacy.deadline,applicationUrl:item.applicationUrl||legacy.applicationUrl,applicationMethod:item.applicationMethod||legacy.applicationMethod,amount:item.amount||legacy.amount,eligibility:item.eligibility||legacy.eligibility,requirements:item.requirements||legacy.requirements}:item,sourceState=(status?.sources||[]).find(source=>item.sourceId?source.id===item.sourceId:source.url===item.sourceUrl||source.name===item.sourceName);return <OpportunityCard key={`auto-${item.id}`} verdict={verdicts?.auto?.[item.id]} item={displayItem} record={record} sourceState={sourceState} documents={workspace.documents||[]} needs={workspace.needs||[]} save={save} legacyRecord={legacyRecord} taskTracked={(workspace.tasks||[]).some(task=>task.status!=='مكتملة'&&(task.relatedType==='فرصة مرصودة'&&task.relatedId===item.id||legacy&&task.relatedType==='فرصة'&&task.relatedId===legacy.id))} onCreateTask={createOpportunityTask}/>;};
  const renderManual=item=><ManualOpportunityCard key={`manual-${item.id}`} verdict={verdicts?.manual?.[item.id]} item={item} needName={workspace.needs?.find(n=>n.id===item.needId)?.name} documents={workspace.documents||[]} onEdit={record=>{setManualError('');setManualModal(record);}} onDelete={deleteManual} onChangeStatus={changeManual} onAddTask={addTask} taskTracked={(workspace.tasks||[]).some(task=>task.status!=='مكتملة'&&task.relatedType==='فرصة'&&String(task.relatedId)===String(item.id))}/>;
  const emptyText=loading?'جارٍ تحميل نتائج الرصد…':(items.length||manualDisplayRecords.length)?'لا توجد نتائج مطابقة؛ جرّب كلمة بحث أخرى أو غيّر الفلاتر.':status?.running?'الفحص يعمل الآن؛ ستظهر الفرص الجديدة عند اكتماله.':manual.length?'تم دمج الفرص المطابقة مع سجل الفرص المرصودة آليًا دون حذف بياناتها.':'لم يرصد الفحص الحالي إعلانًا مطابقًا ولم تُسجل فرص واردة بعد. سجّل فرصة مع رابط مصدرها وموعدها.';
  return <><PageTitle title="الفرص المرصودة" description="فرص من مواقع الجهات وإعلاناتها ومما يسجله الفريق." action={<div className="monitor-actions opp-head-actions"><Button variant="primary" onClick={()=>{setManualError('');setManualModal({status:'مرصودة'});}}><Icon name="plus" size={17}/> تسجيل فرصة</Button><Button onClick={()=>{setManualError('');setManualModal({quick:true});}}>إعلان سريع</Button><Button disabled={busy||status?.running} onClick={scan}>{busy||status?.running?'الفحص جارٍ…':'فحص المصادر'}</Button>{failedSources.length>0&&<Button disabled={busy||status?.running} onClick={retryFailed}>{busy?'جارٍ تجهيز إعادة الفحص…':`إعادة فحص المتعذرة (${failedSources.length})`}</Button>}</div>}/>
    <StandingBoard title="أين تقف فرص التمويل" subtitle={`${countLabel(trackedFundingItems.length,'فرصة')}، كل فرصة في خانة واحدة`} buckets={[
      {key:'open',tone:'teal',count:openFundingCount,label:'مفتوحة الآن',note:openFundingCount?`تناسب قلبي: ${suitableOpenCount} · تغلق خلال 30 يومًا: ${closingSoonCount}`:'لا فرصة مفتوحة الآن',value:'مفتوح'},
      {key:'seasonal',tone:'mint',count:seasonalFundingCount,label:'موسمية',note:'تفتح في موعدها المعلن',value:'موسمي'},
      {key:'undated',tone:'sand',count:undatedFundingCount,label:'بلا موعد معلن',note:'المصدر لا يذكر حالة ولا موعدًا',value:'يحتاج تحقق'},
      {key:'closed',tone:'grey',count:closedFundingCount,label:'مغلقة',note:'انتهى موعدها أو أُعلن إغلاقها',value:'مغلق'},
    ].map(b=>({...b,pressed:windowFilter===b.value,onClick:()=>showWindow(b.value),title:`${b.label}: اعرضها في القائمة`}))} note={`من صفحات الجهات أو من إعلانات موقع المناسب كما قرأها الرصد، أو من تحقق الفريق؛ يظهر المصدر وتاريخه في كل بطاقة · ${scanNote} · نجح فحص ${status?.succeeded||0} من ${sourceTotal} مصدرًا`}/>
    <details className="q-howto"><summary><span>يقرأ الرصد الصفحات المسجلة، ويضع كل فرصة في خانة واحدة بحسب ما يذكره المصدر.</span><b>كيف يعمل المرصد؟</b></summary><ul>
      <li>الفحص الآلي يراجع الصفحات الرسمية المسجلة وإعلانات المنح في موقع المناسب، ولا يغطي الإنترنت كاملًا. سجّل في «الواردة» الفرص التي يصل خبرها للفريق من أي مصدر: المواقع والتعاميم والبريد ووسائل التواصل.</li>
      <li>«مفتوحة الآن»: المصدر يذكر أن التقديم مفتوح، أو يذكر موعدًا نهائيًا لم يمضِ، ولا يُنتظر اعتماد أحد من الفريق. «مغلقة»: مضى الموعد أو أعلنت الإغلاق. «بلا موعد معلن»: الإعلان لا يذكر موعدًا ولا حالة، فالخطوة فتح الإعلان أو التواصل مع الجهة. إذا سجّل الفريق حالة النافذة خلال 30 يومًا فهي المعتمدة.</li><li>قبل الإرسال راجع شروط الأهلية في الإعلان الرسمي؛ الرصد يقرأ الموعد والحالة ولا يحكم على أهلية قلبي.</li>
      <li>حالة نافذة التقديم لدى الجهة منفصلة عن مرحلة طلب الجمعية؛ البطاقة تعرض الأهم منهما، والتفاصيل تعرض الاثنين.</li>
      <li>«الصلة بقلبي» ترشيح أولي من وصف الجهة وتصنيف الخدمة؛ لا يثبت أهلية قلبي أو أن نافذة التقديم مفتوحة.</li>
      <li>{scanNote}.</li>
    </ul></details>
    {status?.running&&<section className="monitor-progress" role="status" aria-live="polite"><div><strong>الفحص جارٍ</strong><span>تمت مراجعة {scanCompleted} من {scanTotal} مصدرًا · {status.scanScope==='selected'?'إعادة فحص المصادر المتعثرة':'فحص كامل'}</span></div><progress max="100" value={scanProgress} aria-label={`تقدم الفحص ${scanProgress}%`}/></section>}
    {error&&<Notice tone="red">{error}</Notice>}{status?.error&&<Notice tone="red">تعذّر إكمال الفحص الأخير: {status.error}</Notice>}
    <section className="opp-list-section" id="manual-opportunities" aria-labelledby="opp-list">
      <SectionHead title="الفرص" id="opp-list"/>
      {!noneYet&&<><FilterChips label="مصدر الفرصة" value={segment} onChange={value=>{setSegment(value);resetPage();}} options={[['all','الكل',manualMatches.length+autoMatches.length],['manual','الواردة',manualMatches.length],['auto','المرصودة آليًا',autoMatches.length]]}/>
      <div className="opp-toolbar"><SearchBox value={query} onChange={value=>{setQuery(value);resetPage();}} placeholder="ابحث عن فرصة أو جهة أو مجال"/><button type="button" className={`button opp-filter-toggle${activeFilterCount?' has-active':''}`} aria-expanded={filtersOpen} aria-controls="opp-filters" onClick={()=>setFiltersOpen(value=>!value)}><Icon name="filter" size={16}/>تصفية{activeFilterCount>0&&<span className="q-count">{formatNumber(activeFilterCount)}</span>}</button></div>
      <div id="opp-filters" className={`opp-filters${filtersOpen?' is-open':''}`}>
        <label className="filter-select-label">حالة النافذة<select value={windowFilter} onChange={e=>{setWindowFilter(e.target.value);resetPage();}}><option value="">كل الحالات</option>{applicationWindowStatuses.map(s=><option key={s} value={s}>{windowStatusText(s)}</option>)}</select></label>
        {segment!=='auto'&&<label className="filter-select-label">مرحلة الفرصة الواردة<select value={manualStatus} onChange={e=>{setManualStatus(e.target.value);resetPage();}}><option value="">كل المراحل</option>{manualOpportunityStatuses.map(s=><option key={s} value={s}>{stageText(s)}</option>)}</select></label>}
        {segment!=='manual'&&<label className="filter-select-label">نوع العرض المرصود<select value={autoKind} onChange={e=>{setAutoKind(e.target.value);resetPage();}}><option value="">كل الأنواع · {queriedAutomaticItems.length}</option><option value="grants">منح وفرص أخرى · {queriedAutomaticItems.length-queriedAutomaticItems.filter(isCatalogOffer).length}</option><option value="services">خدمات ومزايا الجمعيات · {queriedAutomaticItems.filter(isCatalogOffer).length}</option></select></label>}
        {segment!=='manual'&&dismissedAuto.length>0&&<label className="filter-check-label"><input type="checkbox" checked={showDismissed} onChange={e=>{setShowDismissed(e.target.checked);resetPage();}}/> المستبعدة «لا يناسبنا» فقط · {formatNumber(dismissedAuto.length)}</label>}
        {segment!=='manual'&&<label className="filter-select-label">صلة العرض بقلبي<select value={autoFit} onChange={e=>{setAutoFit(e.target.value);resetPage();}}><option value="">كل درجات الصلة · {typedAutomaticItems.length}</option>{fitCategories.map(category=><option key={category} value={category}>{category} · {typedAutomaticItems.filter(item=>item.fitCategory===category).length}</option>)}</select></label>}
      </div>
      <p className="q-count-line" aria-live="polite">{countLabel(combined.length,'فرصة')}{autoKind==='grants'&&segment!=='manual'&&queriedAutomaticItems.some(isCatalogOffer)?' · الخدمات والمزايا من «تصفية»':''}</p>
      </>}{visible.length?<div className="opp-list">{visible.map(entry=>entry.kind==='auto'?renderAuto(entry.item):renderManual(entry.item))}</div>:(loading?<Skeleton kind="cards"/>:<Empty title={query||activeFilterCount?'لا نتائج مطابقة':'لا توجد فرص بعد'} action={query||activeFilterCount?<Button onClick={()=>{setQuery('');setWindowFilter('');setManualStatus('');setAutoFit('');setAutoKind('grants');resetPage();}}>مسح التصفية</Button>:<Button onClick={()=>{setManualError('');setManualModal({status:'مرصودة'});}}>تسجيل فرصة</Button>}>{emptyText}</Empty>)}
      {combined.length>pageSize&&<div className="opportunity-pagination"><Button variant="secondary" type="button" disabled={page===0} onClick={()=>setPage(p=>Math.max(0,p-1))}>السابق</Button><span>صفحة {page+1} من {pageCount} · عرض {page*pageSize+1}–{Math.min((page+1)*pageSize,combined.length)} من {combined.length}</span><Button variant="secondary" type="button" disabled={page>=pageCount-1} onClick={()=>setPage(p=>Math.min(pageCount-1,p+1))}>التالي</Button></div>}
    </section>
    <section className="opp-sources">
      <SectionHead title="المصادر المراقبة">قائمة المصادر الرسمية؛ بعضها آلي وبعضها يحتاج مراجعة بشرية.</SectionHead>
      <details className="source-disclosure" id="monitor-sources"><summary>عرض حالة كل مصدر</summary><div className="source-list">{status?.sources?.map(s=>{const relatedTasks=workspace.tasks||[],task=relatedTasks.find(item=>item.status!=='مكتملة'&&item.relatedType==='مصدر رصد'&&String(item.relatedId)===String(s.id))||relatedTasks.find(item=>hasOpenMonitorSourceTask([item],s.id)),newOpportunity=s.review?.result==='رُصد إعلان جديد',captureHref=`/opportunities.html?add=manual&sourceName=${encodeURIComponent(s.name)}&sourceUrl=${encodeURIComponent(s.url)}#manual-opportunities`;return <div className="source-row" key={s.id}><span><strong>{s.name}</strong><small><a href={s.url} target="_blank" rel="noopener noreferrer">زيارة المصدر <Icon name="external" size={13}/></a>{s.lastCheckedAt&&` · ${s.manualOnly?'آخر محاولة آلية':'فُحص'} ${formatDate(s.lastCheckedAt)}`}{s.pagesChecked&&` · ${countLabel(s.pagesChecked,'صفحة')}`}</small>{s.catalogSnapshot&&<small>منتجات متاحة للطلب في المتجر: {s.catalogSnapshot.availableProductCount} من {s.catalogSnapshot.productCount} · آخر رصد {formatDate(s.catalogSnapshot.checkedAt)}. حُفظت أعداد مجمعة فقط دون أسماء أو تفاصيل المنتجات.</small>}{s.newsWatch&&<><small>يتابع {s.newsWatch.watching} جهة وموضوعًا في الأخبار: الصناديق الوطنية ومنصة إحسان والمسؤولية الاجتماعية لكبرى الشركات والجهات الصحية في المرصد، ويُبقي ما نُشر خلال 45 يومًا عن منحة أو دعم صحي فقط.{s.newsWatch.searched!=null&&` آخر فحص: ${s.newsWatch.searched} بحثًا، ${s.newsWatch.kept} خبرًا ذا صلة.`} {s.newsWatch.x}.</small>{s.newsWatch.dropped?.length>0&&<small className="news-dropped">ما استُبعد في آخر فحص: {s.newsWatch.dropped.map(d=>`${d.label} (${formatNumber(d.count)})`).join('، ')}.</small>}{s.newsWatch.nearMisses?.length>0&&<details className="news-near"><summary>أخبار ذكرت جهة ولم تُعتمد آليًا ({formatNumber(s.newsWatch.nearMisses.length)}) — راجعها، فقد تكون مدخلًا لشراكة</summary><ul>{s.newsWatch.nearMisses.map(m=><li key={m.url}><a href={m.url} target="_blank" rel="noopener noreferrer">{m.title}</a><small>{m.funder}{m.outlet?` · ${m.outlet}`:''} · {formatDate(m.published.slice(0,10))}</small></li>)}</ul></details>}</>}{s.manualOnly&&s.manualReason&&<small>{s.manualReason}</small>}{s.review&&<small>آخر مراجعة يدوية: {formatDate(s.review.checkedAt)} · {s.review.reviewer} · {s.review.result}</small>}<small>{/^20\d{2}-\d{2}-\d{2}$/.test(s.review?.nextReviewDate||'')?`${s.review.nextReviewDate<today()?'مراجعة متأخرة':'المراجعة القادمة'} · ${formatDate(s.review.nextReviewDate)}`:s.review?'موعد المراجعة القادمة غير مسجل':'لم تسجل مراجعة أو موعد للمصدر'}</small>{s.review?.notes&&<small>{s.review.notes}</small>}</span><div className="source-row-status"><Tag tone={s.manualOnly?'amber':s.error?'red':s.lastCheckedAt?'green':'muted'} title={s.manualOnly?s.manualReason||undefined:s.error||undefined}>{s.manualOnly?'مراجعة يدوية':s.error?sourceErrorLabel(s.error):s.lastCheckedAt?'تم الفحص':'قيد المراقبة'}</Tag>{(s.error||s.manualOnly)&&<Button type="button" onClick={()=>openSourceReview(s)}>سجّل المراجعة</Button>}{newOpportunity&&<a className="text-link" href={captureHref}>أضف الفرصة للصندوق</a>}{(s.error||s.manualOnly)&&(task?<a className="text-link" href={`/tasks.html#task-${encodeURIComponent(task.id)}`}>فتح المهمة <Icon name="arrow" size={12}/></a>:<Button type="button" disabled={sourceTaskBusy===s.id} onClick={()=>createSourceTask(s)}>{sourceTaskBusy===s.id?'جارٍ التسجيل…':s.manualOnly?'إنشاء مهمة مراجعة':'إنشاء مهمة تحقق'}</Button>)}</div></div>})}</div></details>
    </section>
    {manualModal?.quick&&<Modal title="إعلان سريع" onClose={()=>setManualModal(null)}><form className="form-grid form-wide" onSubmit={saveManual}>
      <FormField label="الجهة" name="sourceName" required/><FormField label="رابط الإعلان" name="opportunityUrl" type="url" placeholder="https://x.com/…" required/><FormField label="يفتح في" name="openingDate" type="date" required/><FormField label="يغلق في" name="deadline" type="date" required/>
      <p className="form-hint">يظهر في القائمة مباشرة بحسب تاريخيه، ويدخل في سجل دورات الجهة.</p>
      {manualError&&<p className="form-error" role="alert">{manualError}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setManualModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ الإعلان</Button></div></form></Modal>}
    {manualModal&&!manualModal.quick&&<Modal title={manualModal.id?'تعديل بيانات الفرصة':'تسجيل فرصة جديدة'} onClose={()=>setManualModal(null)}><form className="form-grid form-wide" onSubmit={saveManual}><input type="hidden" name="id" value={manualModal.id||''}/><input type="hidden" name="baseUpdatedAt" value={manualModal.updatedAt||''}/><FormField label="اسم الفرصة أو الإعلان" name="title" value={manualModal.title||''} required/><FormField label="الجهة المعلنة" name="sourceName" value={manualModal.sourceName||''} placeholder="اسم المانح أو الجهة"/><FormField label="رابط المصدر" name="sourceUrl" type="url" value={manualModal.sourceUrl||''} placeholder="https://…"/><FormField label="رابط الإعلان" name="opportunityUrl" type="url" value={manualModal.opportunityUrl||''} placeholder="https://…"/><FormField label="رابط التقديم المباشر" name="applicationUrl" type="text" value={manualModal.applicationUrl||''} placeholder="https://… أو mailto:البريد الرسمي"/><FormField label="رابط نموذج الطلب الرسمي" name="formUrl" type="url" value={manualModal.formUrl||''} placeholder="رابط Word أو PDF من موقع الجهة"/><FormField label="حالة نافذة التقديم" name="windowStatus" value={manualModal.windowStatus||'يحتاج تحقق'}><select name="windowStatus" defaultValue={manualModal.windowStatus||'يحتاج تحقق'}>{applicationWindowStatuses.map(s=><option key={s} value={s}>{windowStatusText(s)}</option>)}</select></FormField><FormField label="اسم من تحقّق من المصدر الرسمي" name="windowVerifiedBy" value={manualModal.windowVerifiedBy||''} placeholder="مطلوب إذا اخترت مفتوحًا أو مغلقًا أو موسميًا"/><p className="form-hint">يُحفظ تاريخ التحقق تلقائيًا عند تسجيل اسم المراجع وحالة النافذة. لا تعتمد الحالة دون فتح رابط المصدر.</p><FormField label="آلية التقديم" name="applicationMethod" value={manualModal.applicationMethod||''} placeholder="عبر بوابة، نموذج، بريد، أو تواصل مباشر" required/><FormField label="تاريخ الفتح" name="openingDate" type="date" value={manualModal.openingDate||''}/><FormField label="الموعد النهائي" name="deadline" type="date" value={manualModal.deadline||''}/><FormField label="قيمة الدعم أو نطاقه" name="amount" value={manualModal.amount||''} placeholder="إن كان معلنًا"/><FormField label="المجال" name="category" value={manualModal.category||''} placeholder="صحي / تشغيلي / شراكة"/><FormField label="احتياج قلبي المرتبط" name="needId" value={manualModal.needId||''}><select name="needId" defaultValue={manualModal.needId||''}><option value="">بدون ربط حالي</option>{(workspace.needs||[]).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></FormField><FormField label="حالة الفرصة" name="status" value={manualModal.status||'مرصودة'}><select name="status" defaultValue={manualModal.status||'مرصودة'}>{manualOpportunityStatuses.map(s=><option key={s} value={s}>{stageText(s)}</option>)}</select></FormField><FormField label="مسؤول المتابعة" name="owner" value={manualModal.owner||''}/><FormField label="أهلية الجمعية" name="eligibility" value={manualModal.eligibility||''} placeholder="شروط الأهلية كما وردت"/><FormField label="متطلبات التقديم" name="requirements" value={manualModal.requirements||''}><textarea name="requirements" rows="3" defaultValue={manualModal.requirements||''}/></FormField><FormField label="الخطوة القادمة" name="nextAction" value={manualModal.nextAction||''} placeholder="مثال: تأكيد الأهلية مع الجهة"/><FormField label="تاريخ المتابعة" name="nextFollowup" type="date" value={manualModal.nextFollowup||''}/><FormField label="ملاحظات" name="notes" value={manualModal.notes||''}><textarea name="notes" rows="3" defaultValue={manualModal.notes||''}/></FormField>{manualError&&<p className="form-error" role="alert">{manualError}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setManualModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ الفرصة</Button></div></form></Modal>}
    {sourceReviewModal&&<Modal title="تسجيل مراجعة يدوية للمصدر" onClose={()=>setSourceReviewModal(null)}><form className="form-grid" onSubmit={saveSourceReview}><FormField label="المصدر" name="sourceName" value={sourceReviewModal.name}><input value={sourceReviewModal.name} readOnly/></FormField><FormField label="اسم المراجع" name="reviewer" value={sourceReviewModal.review?.reviewer||''} required/><FormField label="نتيجة المراجعة" name="result"><select name="result" value={sourceReviewModal.result} onChange={event=>{const result=event.target.value;setSourceReviewModal(current=>({...current,result}));setSourceReviewDate(nextManualReviewDate(result));}}><option>لا يوجد تحديث</option><option>رُصد إعلان جديد</option><option>متابعة مع الجهة</option><option>تعذر التحقق</option></select></FormField><FormField label="ماذا راجعت أو ما نتيجة الفحص؟" name="notes"><textarea name="notes" rows="3" defaultValue={sourceReviewModal.review?.notes||''} placeholder="اكتب ما فحصته، أو ملخص الإعلان، أو سبب المتابعة" required/></FormField><label className="form-field">موعد المراجعة القادمة<input name="nextReviewDate" type="date" min={today()} value={sourceReviewDate} onChange={event=>setSourceReviewDate(event.target.value)} required/></label><small className="form-hint">الموعد المقترح: ٣ أيام عند تعذر التحقق، ٧ أيام عند متابعة الجهة أو رصد إعلان، و٣٠ يومًا عند عدم وجود تحديث. يمكنك تعديله بحسب دورة المصدر.</small>{sourceReviewModal.result==='رُصد إعلان جديد'&&<Notice tone="amber">بعد الحفظ، استخدم «أضف الفرصة للصندوق» في المصدر لتسجيل الإعلان وموعده ورابط تقديمه.</Notice>}{sourceReviewError&&<p className="form-error" role="alert">{sourceReviewError}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setSourceReviewModal(null)}>إلغاء</Button><Button type="submit" variant="primary" disabled={sourceReviewBusy}>{sourceReviewBusy?'يحفظ…':'حفظ المراجعة'}</Button></div></form></Modal>}
  </>;
}

// «#auto-…», «#manual-…» and «#donor-…» name one request.
function applicationHash(){const match=location.hash.match(/^#((?:auto|manual|donor)-.+)$/);try{return match?decodeURIComponent(match[1]):'';}catch{return '';}}
function Applications({data,workspace,mutate,reloadWorkspace}) {
  const [query,setQuery]=useState(''),[message,setMessage]=useState(''),[saving,setSaving]=useState(''),[drafts,setDrafts]=useState({}),[monitored,setMonitored]=useState([]),[loadingMonitored,setLoadingMonitored]=useState(true),[focus,reloadFocus,focusError]=useFocus(),[target,setTarget]=useState(applicationHash),[view,setView]=useState(()=>applicationHash()?'list':'stages'),[funding,setFunding]=useState({cases:[],alerts:[]});
  const reloadFunding=async()=>{try{setFunding(await api('/api/case-funding'));}catch{}};
  useEffect(()=>{reloadFunding();},[]);
  const caseOf=needId=>funding.cases.find(c=>c.needId===String(needId||''))||null;
  const alertsOf=key=>funding.alerts.filter(a=>a.key===key);
  const reloadMonitored=async()=>{try{setMonitored(await api('/api/opportunities'));}catch(error){setMessage(error.message);}finally{setLoadingMonitored(false);}};
  useEffect(()=>{reloadMonitored();},[]);
  const activeStage=stage=>['تم التحقق','قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(stage);
  const donorRows=data.filter(d=>{const record=workspace.applications?.[String(d.id)]||{},stage=record.status||d['حالة التقديم'];return ['قيد التجهيز','تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(stage)||Boolean(record.date||record.reference||record.owner);}).map(d=>({key:`donor-${d.id}`,kind:'donor',id:d.id,title:d['الجهة'],subtitle:[donorRouteLabel(d),d['نوع الدعم']].filter(v=>v&&v!=='غير محدد'&&v!=='يحتاج تصنيف').join(' · '),href:`/organization.html?id=${d.id}`,applicationUrl:d['رابط التقديم'],record:workspace.applications?.[String(d.id)]||{status:d['حالة التقديم']||'لم يقدم',owner:'',date:'',reference:''}}));
  const legacyFor=item=>item.opportunityUrl?(workspace.manualOpportunities||[]).find(record=>canonicalOpportunityUrl(record.opportunityUrl)===canonicalOpportunityUrl(item.opportunityUrl)):null;
  const automaticRows=monitored.map(item=>{const legacy=legacyFor(item),record=workspace.opportunityApplications?.[item.id]||(legacy?{status:opportunityStatuses.includes(legacy.status)?legacy.status:'يحتاج تحقق',owner:legacy.owner||'',date:'',reference:'',windowStatus:'يحتاج تحقق',windowVerifiedBy:''}:null);return {key:`auto-${item.id}`,kind:'auto',id:item.id,title:item.title,subtitle:item.sourceName,href:`/opportunities.html#auto-${item.id}`,applicationUrl:item.applicationUrl||legacy?.applicationUrl,deadline:item.deadline||legacy?.deadline,record};}).filter(item=>activeStage(item.record?.status));
  const autoUrls=new Set(monitored.map(item=>canonicalOpportunityUrl(item.opportunityUrl)).filter(Boolean));
  const manualRows=(workspace.manualOpportunities||[]).filter(item=>activeStage(item.status)&&!(item.opportunityUrl&&autoUrls.has(canonicalOpportunityUrl(item.opportunityUrl)))).map(item=>({key:`manual-${item.id}`,kind:'manual',id:item.id,title:item.title,subtitle:item.sourceName||'فرصة مسجلة يدويًا',href:`/opportunities.html#manual-${item.id}`,applicationUrl:item.applicationUrl,deadline:item.deadline,record:item}));
  const rows=[...automaticRows,...manualRows,...donorRows].map(row=>({...row,record:{...row.record,...drafts[row.key]}})).filter(row=>!query||textSearch(row,query));
  const update=(row,key,value)=>{setMessage('');setDrafts(v=>({...v,[row.key]:{...v[row.key],[key]:value}}));};
  const submit=async row=>{setSaving(row.key);setMessage('');try{const {capOverrideBy,capOverrideReason,capOverride,history,...rest}=row.record,body={...rest,status:row.record.status||'قيد التجهيز',date:row.record.date||'',reference:row.record.reference||'',owner:row.record.owner||'',needId:row.record.needId||'',...(capOverrideBy||capOverrideReason?{capOverride:{by:capOverrideBy||'',reason:capOverrideReason||''}}:{})};if(row.kind==='auto'){await mutate(`/api/opportunity-applications/${row.id}`,'PUT',{...body,windowStatus:row.record.windowStatus||'يحتاج تحقق',windowVerifiedBy:row.record.windowVerifiedBy||''});await reloadMonitored();}else if(row.kind==='manual'){await mutate(`/api/manual-opportunities/${row.id}`,'PUT',body);}else{await mutate(`/api/applications/${row.id}`,'PUT',body);}await reloadWorkspace();await reloadFunding();reloadFocus();setDrafts(v=>{const next={...v};delete next[row.key];return next;});setMessage('تم حفظ تحديث الطلب.');}catch(error){setMessage(error.message);}finally{setSaving('');}};
  // One view at a time: the stages, or the list with the update forms. Opening a request moves to its row in the list.
  const openRow=key=>{setQuery('');setView('list');setTarget(key);};
  useEffect(()=>{const onHash=()=>{const key=applicationHash();if(key)openRow(key);};window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);},[]);
  const hasStages=Boolean(focus?.pipeline.columns.some(c=>c.items.length)),showStages=view==='stages'&&!focusError&&(!focus||hasStages);
  useEffect(()=>{if(!target||showStages)return;const timer=setTimeout(()=>{const el=document.getElementById(target);if(!el)return;setTarget('');const form=el.querySelector('details');if(form)form.open=true;el.scrollIntoView({behavior:'smooth',block:'start'});el.classList.add('flash');setTimeout(()=>el.classList.remove('flash'),1600);},60);return()=>clearTimeout(timer);},[target,showStages,rows.length]);
  const statusOptions=row=>row.kind==='auto'?opportunityStatuses:row.kind==='manual'?manualOpportunityStatuses:applicationStatuses;
  return <><PageTitle title="مسار الطلبات" description="كل طلب في مرحلته حتى القرار."/>{hasStages&&<FilterChips label="طريقة العرض" value={view} onChange={setView} options={[['stages','حسب المرحلة'],['list','القائمة']]}/>}{showStages&&(focus?<PipelineBoard pipeline={focus.pipeline} onOpen={openRow}/>:<Skeleton kind="cards"/>)}{funding.alerts.length>0&&<div className="case-funding-alerts" role="status"><strong>تنبيه تمويل مزدوج محتمل · {countLabel(funding.alerts.length,'طلب')}</strong>{funding.alerts.map(a=><p key={a.key}><a href={`#${a.key}`}>{a.funder}</a>: {a.text}</p>)}</div>}{!showStages&&<>{(rows.length>0||query)&&<div className="filter-panel"><SearchBox value={query} onChange={setQuery} placeholder="ابحث باسم الفرصة أو الجهة"/><span className="filter-count">{countLabel(rows.length,'طلب')}</span></div>}
    <ShowMore className="application-list" items={rows} limit={8} expand={Boolean(target)}>{row=>{const record=row.record;return <article className="application-card" id={row.key} key={row.key}><div className="application-head"><div><a href={row.href}>{row.title}</a><small>{row.subtitle}{row.deadline?` · آخر موعد ${formatDate(row.deadline)}`:''}</small></div><Tag tone={stageTone(record.status)}>{stageText(record.status)}</Tag></div><div className="application-link-row">{row.applicationUrl?<a className="inline-link" href={row.applicationUrl} target="_blank" rel="noopener noreferrer">فتح رابط التقديم <Icon name="external" size={14}/></a>:<Tag tone="amber">رابط مباشر غير مسجل</Tag>}<a className="inline-link" href={row.href}>تفاصيل الفرصة <Icon name="arrow" size={14}/></a></div>{(()=>{const c=caseOf(record.needId);if(!record.needId)return ['قيد التجهيز','تم التقديم','قيد المراجعة','مقبول'].includes(record.status)?<p className="case-funding-line"><Tag tone="red">غير مرتبط بحالة</Tag> اربط الطلب بالحالة أو المشروع الذي يخدمه.</p>:null;const name=(workspace.needs||[]).find(n=>String(n.id)===String(record.needId))?.name||'حالة';return <p className="case-funding-line"><Tag tone={c?.overCommitted?'red':'muted'}>{c?.code||name}</Tag> {c?<>المتبقي من الحالة {c.remaining===null?'غير معروف':sar(c.remaining)} · المطلوب في الطلبات المفتوحة {sar(c.committed)}{c.overCommitted?' · يتجاوز المتبقي':''}{c.stale?<span className="tone-amber"> · أرقام قلبي غير محدّثة{c.qalbiUpdatedAt?` منذ ${formatDate(String(c.qalbiUpdatedAt).slice(0,10))}`:''}</span>:''}</>:name}</p>;})()}{alertsOf(row.key).map(a=><p key={a.text} className={`case-funding-alert tone-${a.tone}`} role="status">{a.text}</p>)}{record.capOverride&&<p className="case-funding-line"><small>قرار تجاوز سقف الحالة: {record.capOverride.by} · {record.capOverride.reason}</small></p>}<details className="q-disclosure application-update"><summary>تحديث الطلب{record.owner?` · ${record.owner}`:''}</summary><div className="application-fields"><label>مرحلة الطلب<select value={record.status||''} onChange={e=>update(row,'status',e.target.value)}>{statusOptions(row).map(status=><option key={status} value={status}>{stageText(status)}</option>)}</select></label><label>الحالة أو المشروع الذي يخدمه الطلب<select value={record.needId||''} onChange={e=>update(row,'needId',e.target.value)}><option value="">لم يُربط بعد</option>{(workspace.needs||[]).map(n=><option key={n.id} value={n.id}>{n.qalbi?.code?`${n.qalbi.code} · `:''}{n.name}</option>)}</select></label><label>مسؤول الطلب<input value={record.owner||''} onChange={e=>update(row,'owner',e.target.value)} placeholder="اسم المسؤول"/></label><label>تاريخ التقديم<input type="date" value={record.date||''} onChange={e=>update(row,'date',e.target.value)}/></label><label>رقم الطلب من منصة الجهة<input value={record.reference||''} onChange={e=>update(row,'reference',e.target.value)} placeholder="من رسالة التأكيد أو صفحة الطلب"/></label>{['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(record.status)&&!String(record.reference||'').trim()&&<small className="form-hint reference-hint">رقم الطلب هو دليل التقديم المعتمد. سجّله من منصة الجهة، أو اكتب «بالبريد» إن كان التقديم بخطاب.</small>}{['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(record.status)&&<label>المبلغ المطلوب (ريال)<input type="number" min="0" value={record.requestedAmount??''} onChange={e=>update(row,'requestedAmount',e.target.value)}/></label>}{['مقبول','مرفوض'].includes(record.status)&&<label>تاريخ القرار<input type="date" value={record.decisionDate||''} onChange={e=>update(row,'decisionDate',e.target.value)}/></label>}{record.status==='مقبول'&&<><label>المبلغ المعتمد (ريال)<input type="number" min="0" value={record.approvedAmount??''} onChange={e=>update(row,'approvedAmount',e.target.value)}/></label><label>المبلغ المستلم فعليًا (ريال)<input type="number" min="0" value={record.receivedAmount??''} onChange={e=>update(row,'receivedAmount',e.target.value)}/></label><label>تاريخ الاستلام<input type="date" value={record.receivedOn||''} onChange={e=>update(row,'receivedOn',e.target.value)}/></label><label>إثبات الاستلام (من الوثائق)<select value={record.receiptDocumentId||''} onChange={e=>update(row,'receiptDocumentId',e.target.value)}><option value="">اختر إشعار التحويل أو سند القبض</option>{(workspace.documents||[]).map(d=><option key={d.id} value={d.id}>{d.displayName||d.name||d.id}</option>)}</select></label></>}{record.needId&&['قيد التجهيز','تم التقديم','قيد المراجعة','مقبول'].includes(record.status)&&<details className="cap-override"><summary>قرار تجاوز سقف الحالة (عند الحاجة)</summary><label>اسم من اتخذ القرار<input value={record.capOverrideBy??''} onChange={e=>update(row,'capOverrideBy',e.target.value)}/></label><label>سبب القرار<input value={record.capOverrideReason??''} onChange={e=>update(row,'capOverrideReason',e.target.value)} placeholder="مثال: الجهة لا تموّل عادةً المبلغ كاملًا"/></label></details>}{record.status==='مرفوض'&&<><label>سبب الاعتذار كما ورد من الجهة<input value={record.rejectionReason||''} onChange={e=>update(row,'rejectionReason',e.target.value)} placeholder="إن ذُكر"/></label><label>الدرس المستفاد للطلب القادم<input value={record.lessonLearned||''} onChange={e=>update(row,'lessonLearned',e.target.value)}/></label></>}<Button variant="secondary" disabled={saving===row.key} onClick={()=>submit(row)}>{saving===row.key?'يحفظ…':'حفظ التحديث'}</Button></div></details></article>;}}</ShowMore>{!rows.length&&(loadingMonitored?<Skeleton kind="cards"/>:query?<Empty title="لا طلبات تطابق البحث" action={<Button onClick={()=>setQuery('')}>مسح البحث</Button>}>جرّب اسم الجهة أو الفرصة.</Empty>:<Empty title="لا توجد طلبات نشطة" action={<LinkButton href="/index.html#shortlist-title" variant="primary">الجهات الأنسب لقلبي</LinkButton>}>افتح جهة واضغط «ابدأ طلبًا»، وسيظهر الطلب هنا.</Empty>)}</>}{message&&<p className="save-message" role="status">{message}</p>}</>;
}
function canonicalOpportunityUrl(value){try{const url=new URL(value);url.hash='';url.search='';return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/,'')}`.toLowerCase();}catch{return String(value||'').trim().replace(/\/$/,'').toLowerCase();}}

function dStatus(data,id){return data.find(x=>String(x.id)===String(id))?.['حالة التقديم']||'غير موثق في ملف المتابعة';}

/** A task's note: one clamped line, and «التفاصيل» only when that line does not show all of it. */
function TaskNotes({notes}){
  const ref=useRef(null),preview=taskNotesPreview(notes),[cut,setCut]=useState(notes.length>90);
  useLayoutEffect(()=>{const el=ref.current;if(!el)return;const check=()=>setCut(preview!==String(notes).trim()||el.scrollHeight>el.clientHeight+1);check();const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(check):null;ro?.observe(el);return()=>ro?.disconnect();},[notes,preview]);
  return <div className="task-notes-block"><p ref={ref} className="task-notes-preview"><TextWithLinks>{preview}</TextWithLinks></p>{cut&&<details className="task-notes-details q-disclosure"><summary>التفاصيل</summary><p><TextWithLinks>{notes}</TextWithLinks></p></details>}</div>;
}
function taskNotesPreview(value){const firstLine=String(value||'').trim().split(/\n+/)[0].trim();return firstLine.length>190?`${firstLine.slice(0,187).trimEnd()}…`:firstLine;}

// Dialog keyboard behaviour: focus moves into the dialog, Tab stays inside it, Escape closes it,
// and focus returns to the control that opened it.
const FOCUSABLE='a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function Modal({title,onClose,children}) {
  const ref=useRef(null),closeRef=useRef(onClose),titleId=useId();closeRef.current=onClose;
  useEffect(()=>{
    const opener=document.activeElement,box=ref.current;
    const first=[...box.querySelectorAll(FOCUSABLE)].find(el=>!el.closest('header'))||box;first.focus({preventScroll:true});
    const onKey=e=>{
      if(e.key==='Escape'){e.stopPropagation();closeRef.current();return;}
      if(e.key!=='Tab')return;
      const items=[...box.querySelectorAll(FOCUSABLE)].filter(el=>el.offsetParent!==null);if(!items.length)return;
      const head=items[0],tail=items[items.length-1];
      if(e.shiftKey&&document.activeElement===head){e.preventDefault();tail.focus();}else if(!e.shiftKey&&document.activeElement===tail){e.preventDefault();head.focus();}
    };
    box.addEventListener('keydown',onKey);
    // A save error appears next to the buttons, often below the fold on a phone: bring it into view.
    const watcher=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){const alert=node.nodeType===1&&(node.matches('[role=alert]')?node:node.querySelector?.('[role=alert]'));if(alert){alert.scrollIntoView({block:'center'});return;}}});
    watcher.observe(box,{childList:true,subtree:true});
    return()=>{watcher.disconnect();box.removeEventListener('keydown',onKey);if(opener&&document.contains(opener))opener.focus?.({preventScroll:true});};
  },[]);
  return <div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section ref={ref} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}><header><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label="إغلاق" onClick={onClose}><Icon name="close"/></button></header>{children}</section></div>;
}
function FormField({label,name,type='text',value,placeholder='',required=false,step,children,onChange}) { return <label className="form-field">{label}{children||<input name={name} type={type} defaultValue={value??''} placeholder={placeholder} required={required} step={step} onChange={onChange}/>}</label>; }

function Tasks({data,workspace,mutate,reloadWorkspace}) {
  const [modal,setModal]=useState(null),[query,setQuery]=useState(''),[error,setError]=useState(''),[sourceNames,setSourceNames]=useState({}),[opportunityNames,setOpportunityNames]=useState({}),[unassignedOnly,setUnassignedOnly]=useState(()=>new URLSearchParams(window.location.search).get('unassigned')==='1'),[statusFilter,setStatusFilter]=useState('active');
  useEffect(()=>{let active=true;Promise.all([api('/api/monitor/status').catch(()=>null),api('/api/opportunities').catch(()=>[])]).then(([status,opportunities])=>{if(!active)return;if(status)setSourceNames(Object.fromEntries((status.sources||[]).map(source=>[source.id,source.name])));setOpportunityNames(Object.fromEntries((opportunities||[]).map(item=>[String(item.id),item.title])));});return()=>{active=false;};},[]);
  const tasks=workspace.tasks||[];
  // Signed in through Qalbi, the page knows who you are: «مهامي», and new tasks default to you.
  const [me,setMe]=useState(''),mineOnly=new URLSearchParams(window.location.search).get('mine')==='1';
  useEffect(()=>{let on=true;api('/api/auth/status').then(s=>{if(on&&s?.via==='qalbi'&&s.name)setMe(s.name);}).catch(()=>{});return()=>{on=false;};},[]);
  const people=[...new Set([me,...tasks.map(t=>t.owner),...Object.values(workspace.applications||{}).map(a=>a?.owner)].map(x=>String(x||'').trim()).filter(Boolean))];
  const mine=tasks.filter(t=>t.status!=='مكتملة'&&me&&String(t.owner||'').trim()===me);
  const unassigned=tasks.filter(t=>t.status!=='مكتملة'&&!String(t.owner||'').trim());
  const filtered=tasks.filter(t=>(statusFilter==='active'?t.status!=='مكتملة':statusFilter==='completed'?t.status==='مكتملة':true)&&(!unassignedOnly||(t.status!=='مكتملة'&&!String(t.owner||'').trim()))&&(!mineOnly||(me&&String(t.owner||'').trim()===me))&&(!query||textSearch(t,query))).sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));
  useEffect(()=>{if(!location.hash.startsWith('#task-'))return;const id=decodeURIComponent(location.hash.slice(6));let target=document.getElementById(`task-${id}`);if(!target&&statusFilter==='active'&&tasks.some(task=>String(task.id)===id)){setStatusFilter('all');return;}if(target){target.scrollIntoView({behavior:'smooth',block:'center'});target.focus({preventScroll:true});}},[filtered.length,statusFilter]);
  const overdue=tasks.filter(t=>t.status!=='مكتملة'&&t.dueDate&&t.dueDate<today()).length;
  const save=async e=>{e.preventDefault();setError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries()),id=body.id;delete body.id;try{await mutate(id?`/api/tasks/${id}`:'/api/tasks',id?'PUT':'POST',body);await reloadWorkspace();setModal(null);}catch(e){setError(e.message);}};
  const remove=async id=>{if(!confirm('حذف هذه المهمة؟'))return;try{await api(`/api/tasks/${id}`,{method:'DELETE'});await reloadWorkspace();}catch(e){alert(e.message);}};
  return <><PageTitle title="المهام والمتابعات" description="إجراءات التحقق والتجهيز والتقديم حسب المسؤول والموعد." action={<Button variant="primary" onClick={()=>setModal({})}><Icon name="plus" size={17}/> مهمة جديدة</Button>}/><section className="q-figures q-five" aria-label="ملخص المهام"><FigureTile value={tasks.length} label="كل المهام"/><FigureTile value={tasks.filter(t=>t.status==='قيد العمل').length} label="قيد العمل"/><FigureTile value={overdue} label="متأخرة"/>{me&&<FigureLink value={mine.length} label="مهامي" title={mineOnly?'عرض كل المهام':'عرض مهامي'} href={mineOnly?'/tasks.html':'/tasks.html?mine=1'}/>}<FigureLink value={unassigned.length} label="بلا مسؤول" title={unassignedOnly?'عرض كل المهام':'عرض المهام غير المسندة'} href={unassignedOnly?'/tasks.html':'/tasks.html?unassigned=1'}/><FigureTile value={tasks.filter(t=>t.status==='مكتملة').length} label="مكتملة"/></section>{unassigned.length>0&&<Notice><strong>{countLabel(unassigned.length,'مهمة نشطة')} بلا مسؤول.</strong> <a className="text-link" href={unassignedOnly?'/tasks.html':'/tasks.html?unassigned=1'}>{unassignedOnly?'عرض كل المهام':'عرض المهام غير المسندة'} <Icon name="arrow" size={13}/></a></Notice>}<div className="q-list-tools"><SearchBox value={query} onChange={setQuery} placeholder="ابحث عن مهمة أو مسؤول"/><FilterChips label="حالة المهمة" value={statusFilter} onChange={setStatusFilter} options={[['active','المفتوحة',tasks.filter(t=>t.status!=='مكتملة').length],['completed','المكتملة',tasks.filter(t=>t.status==='مكتملة').length],['all','الكل',tasks.length]]}/><span className="q-count-line">{countLabel(filtered.length,'مهمة')}</span></div><ShowMore className="record-list" items={filtered} limit={8} expand={location.hash.startsWith('#task-')}>{t=>{const donor=t.relatedType==='جهة دعم'?data.find(item=>String(item.id)===String(t.relatedId)):null,manualOpportunity=t.relatedType==='فرصة'?workspace.manualOpportunities?.find(o=>o.id===t.relatedId):null,need=['احتياج','مشروع متجر'].includes(t.relatedType)?workspace.needs?.find(n=>String(n.id)===String(t.relatedId)):null,related=t.relatedType==='جهة دعم'?donor?.['الجهة']||t.relatedId:t.relatedType==='مصدر رصد'?sourceNames[t.relatedId]||t.relatedId:t.relatedType==='فرصة'?manualOpportunity?.title||t.relatedId:t.relatedType==='فرصة مرصودة'?opportunityNames[String(t.relatedId)]||t.title.replace(/^تحقق من فرصة:\s*/,''):t.relatedType==='وثائق جاهزية'?'خزنة جاهزية قلبي':t.relatedType==='ترخيص'&&t.relatedId==='donation-site-license'?'تصريح التبرع الإلكتروني':need?.name||t.relatedId,relatedHref=donor?`/organization.html?id=${donor.id}`:manualOpportunity?`/opportunities.html#manual-${manualOpportunity.id}`:t.relatedType==='فرصة مرصودة'?`/opportunities.html#auto-${encodeURIComponent(t.relatedId)}`:t.relatedType==='وثائق جاهزية'?'/requirements.html#qalbi-readiness':t.relatedType==='ترخيص'?'/requirements.html':need?`/needs.html#need-${encodeURIComponent(need.id)}`:'',sourceReviewHref=t.relatedType==='مصدر رصد'?`/opportunities.html?source=${encodeURIComponent(t.relatedId)}#monitor-sources`:'';const urgency=taskDeadline(t.dueDate,t.status),notes=String(t.notes||'').trim();return <article id={`task-${t.id}`} tabIndex={-1} className="record-card task-card" key={t.id}><div className="record-heading"><div><h3>{t.title}</h3>{(relatedHref||related)&&<p>{t.relatedType||'عام'} · {relatedHref?<a className="inline-link" href={relatedHref}>{related} <Icon name="arrow" size={12}/></a>:related}</p>}</div><div className="task-status-group"><Tag tone={t.status==='مكتملة'?'green':t.status==='قيد العمل'?'teal':'muted'}>{t.status||'جديدة'}</Tag>{urgency&&<Tag tone={urgency.tone}>{urgency.label}</Tag>}</div></div><div className="record-meta"><span>الاستحقاق: {formatDate(t.dueDate)}</span><span>المسؤول: {t.owner||'غير معين'}</span></div>{notes&&<TaskNotes notes={notes}/>}<div className="record-actions">{sourceReviewHref&&<a className="button secondary" href={sourceReviewHref}>فتح مراجعة المصدر <Icon name="arrow" size={13}/></a>}<Button onClick={()=>setModal(t)}>تعديل</Button><RowMenu><Button variant="danger" onClick={()=>remove(t.id)}>حذف</Button></RowMenu></div></article>}}</ShowMore>{!filtered.length&&(tasks.length?<Empty title="لا مهام تطابق الاختيار" action={<Button onClick={()=>{setQuery('');setStatusFilter('all');setUnassignedOnly(false);}}>عرض كل المهام</Button>}>غيّر البحث أو الحالة المختارة.</Empty>:<Empty title="لا توجد مهام بعد" action={<Button onClick={()=>setModal({})}>مهمة جديدة</Button>}>سجّل ما يلزم من تحقق أو تجهيز، مع موعده والمسؤول عنه.</Empty>)}
    {modal&&<Modal title={modal.id?'تعديل المهمة':'مهمة جديدة'} onClose={()=>setModal(null)}><form className="form-grid" onSubmit={save}><input type="hidden" name="id" value={modal.id||''}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/><FormField label="عنوان المهمة" name="title" value={modal.title||''} required/><FormField label="مرتبطة بـ" name="relatedType" value={modal.relatedType||''} placeholder="جهة / فرصة / احتياج"/><FormField label="اسم أو رقم مرتبط" name="relatedId" value={modal.relatedId||''}/><FormField label="موعد الاستحقاق" name="dueDate" type="date" value={modal.dueDate||''}/><FormField label="المسؤول" name="owner"><input name="owner" list="task-people" defaultValue={modal.id?(modal.owner||''):(modal.owner||me)} placeholder="اختر من الفريق أو اكتب اسمًا"/><datalist id="task-people">{people.map(n=><option key={n} value={n}/>)}</datalist></FormField><FormField label="الحالة" name="status" value={modal.status||'جديدة'}><select name="status" defaultValue={modal.status||'جديدة'}>{taskStatuses.map(s=><option key={s}>{s}</option>)}</select></FormField><FormField label="ملاحظات" name="notes" value={modal.notes||''}><textarea name="notes" rows="3" defaultValue={modal.notes||''}/></FormField>{error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ المهمة</Button></div></form></Modal>}
  </>;
}

// The Qalbi link's state (cases pulled, grants and their decisions); { on:false } when the link is off.
function useQalbiLink() {
  const [state,setState]=useState(null);
  const load=useCallback(()=>api('/api/qalbi').then(value=>{setState(value);return value;}).catch(()=>setState(value=>value||{on:false})),[]);
  useEffect(()=>{load();},[load]);
  return [state,load,setState];
}
const riyal=n=>n===null||n===undefined?'غير معلن':`${Number(n).toLocaleString('en-US',{maximumFractionDigits:2})} ريال`;
function formatDateTime(value) { if(!value)return '';const date=new Date(value);return Number.isNaN(date.valueOf())?'':new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{calendar:'gregory',numberingSystem:'latn',timeZone:'Asia/Riyadh',day:'numeric',month:'long',hour:'numeric',minute:'2-digit'}).format(date); }
function GrantStatus({grant,onRetry,busy}) {
  return <div className="qalbi-grant-row">
    <span className="qalbi-grant-what"><strong>{riyal(grant.amount)}</strong><small>{grant.funderName}{grant.receivedOn?` · استُلم ${formatDate(grant.receivedOn)}`:''}</small></span>
    <Chip tone={grant.tone} title={grant.error||grant.label}>{grant.label}</Chip>
    {grant.decidedByName&&['approved','rejected'].includes(grant.remoteStatus)&&<small className="qalbi-grant-note">{grant.remoteStatus==='approved'?'اعتمدها':'رفضها'} {grant.decidedByName}{grant.decidedAt?` · ${formatDate(grant.decidedAt)}`:''}</small>}
    {grant.error&&<small className="qalbi-grant-note" role="status">{grant.error}{grant.nextAttemptAt?` المحاولة التالية ${formatDateTime(grant.nextAttemptAt)}.`:''}</small>}
    {grant.retryable&&onRetry&&<button type="button" className="inline-link qalbi-retry" disabled={busy} onClick={()=>onRetry(grant)}>إعادة الإرسال الآن</button>}
  </div>;
}
function QalbiCaseCard({r,grants,onEdit,onRetry,busy,match,onSuggest}) {
  const q=r.qalbi,pct=q.goal>0?Math.min(100,Math.round((q.raised||0)/q.goal*100)):null,stateTone=q.state==='active'?'teal':q.state==='funded'?'solid':'muted';
  return <article id={`need-${r.id}`} className={`need-card qalbi-case${q.state!=='active'?' is-done':''}`}>
    <div className="record-heading"><div><h3>{q.title}</h3><p>{[q.categoryLabel,q.groupLabel].filter(Boolean).join(' · ')||'حالة علاجية'}</p></div>{pct!==null&&<span className="coverage-heart"><MiniHeart level={pct/100}/><strong className="coverage">{pct}%</strong></span>}</div>
    <div className="q-chip-row"><Chip tone={stateTone}>{q.stageLabel||STATE_LABELS[q.state]}</Chip>{q.state!=='active'&&q.stageLabel&&<Chip tone="muted">{STATE_LABELS[q.state]}</Chip>}{q.urgent&&q.state==='active'&&<Chip tone="urgent">عاجلة</Chip>}{q.state==='active'&&q.deadline&&<DeadlineChip value={q.deadline}/>}{q.missing&&<Chip tone="warn">لم تعد منشورة في قلبي</Chip>}<Chip tone="sand" title="رمز الحالة في قلبي"><span dir="ltr">{q.code}</span></Chip></div>
    <div className="amount-row"><span>الهدف <strong>{riyal(q.goal)}</strong></span><span>المجموع <strong>{riyal(q.raised)}</strong></span><span>المتبقي <strong>{riyal(q.remaining)}</strong></span></div>
    {pct!==null&&<div className="progress" role="img" aria-label={`جُمع ${pct}% من الهدف`}><span style={{width:`${pct}%`}}/></div>}
    {grants.length>0&&<div className="qalbi-grants" aria-label="منح المرصد لهذه الحالة"><h4>منح المرصد لهذه الحالة</h4>{grants.map(g=><GrantStatus key={g.radar_id} grant={g} onRetry={onRetry} busy={busy}/>)}</div>}
    {r.notes&&<p className="record-notes">{r.notes}</p>}
    <div className="record-actions">{q.state==='active'&&match?.funders?.length>0&&<Button variant="primary" onClick={()=>onSuggest(match)}>جهات مقترحة ({formatNumber(match.funders.length)}) وملف التقديم</Button>}{q.url&&<a className="button secondary" href={q.url} target="_blank" rel="noopener noreferrer">صفحة الحالة <Icon name="external" size={14}/></a>}<Button onClick={()=>onEdit(r)}>ملف الفريق</Button></div>
  </article>;
}
const STATE_LABELS={active:'قيد الجمع',funded:'اكتمل تمويلها',closed:'مغلقة'};
function QalbiCases({cases,onEdit,reloadWorkspace}) {
  const [link,load,setLink]=useQalbiLink(),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[focus]=useFocus(),[suggest,setSuggest]=useState(null);
  const matchFor=r=>focus?.matches?.find(m=>String(m.caseId)===String(r.id));
  useEffect(()=>{const wanted=new URLSearchParams(location.search).get('case');if(wanted&&focus){const m=focus.matches.find(x=>String(x.caseId)===wanted);if(m)setSuggest(m);}},[focus]);
  if(!link?.on&&!cases.length)return null;
  const grants=link?.grants||[],byNeed=need=>grants.filter(g=>g.needId===String(need.id));
  const active=cases.filter(r=>r.qalbi.state==='active'),done=cases.filter(r=>r.qalbi.state!=='active');
  const remaining=active.reduce((sum,r)=>sum+(Number(r.qalbi.remaining)||0),0),pending=grants.filter(g=>g.remoteStatus==='pending'&&!g.want).length;
  const refresh=async()=>{setBusy(true);setMessage('');try{const next=await api('/api/qalbi/refresh',{method:'POST'});setLink(next);await reloadWorkspace();setMessage(next.lastError?'':'حُدّثت الحالات من قلبي.');}catch(e){setMessage(e.message);}finally{setBusy(false);}};
  const retry=async grant=>{setBusy(true);try{setLink(await api(`/api/qalbi/grants/${encodeURIComponent(grant.radar_id)}/retry`,{method:'POST'}));}catch(e){setMessage(e.message);await load();}finally{setBusy(false);}};
  const card=r=><QalbiCaseCard key={r.id} r={r} grants={byNeed(r)} onEdit={onEdit} onRetry={retry} busy={busy} match={matchFor(r)} onSuggest={setSuggest}/>;
  return <Card id="qalbi-cases" className="qalbi-cases" title="حالات من منصة قلبي" description="تصل الحالات المنشورة من قلبي تلقائيًا كل ربع ساعة. ما يخصصه الفريق لها من تبرعات مستلمة يُرسل إلى قلبي، ولا يظهر في تقدّم الحالة إلا بعد اعتماد الإدارة." action={link?.on&&<Button onClick={refresh} disabled={busy}>{busy?'جارٍ التحديث…':'تحديث من قلبي'}</Button>}>
    <p className="qalbi-sync-line" role="status">{link?.on?(link.lastPullOkAt?`آخر تحديث ${formatDateTime(link.lastPullOkAt)}`:'لم تُجلب الحالات بعد'):'الربط مع قلبي متوقف؛ تظهر آخر بيانات محفوظة.'}{message?` · ${message}`:''}</p>
    {link?.lastError&&<Notice tone="amber">{link.lastError}</Notice>}
    {link?.queue?.failed>0&&<Notice tone="amber">{countLabel(link.queue.failed,'منحة')} لم تصل إلى قلبي بعد؛ تُعاد المحاولة تلقائيًا ولا يضيع شيء.</Notice>}
    {link?.queue?.attention>0&&<Notice tone="red">{countLabel(link.queue.attention,'منحة')} تحتاج مراجعة: قرار قائم في قلبي أو بيانات لم تقبلها. التفاصيل تحت كل حالة.</Notice>}
    <section className="q-figures three" aria-label="ملخص حالات قلبي"><FigureTile value={active.length} label="قيد الجمع"/><FigureTile value={remaining.toLocaleString('en-US')} unit="ريال" label="المتبقي للحالات"/><FigureTile value={pending} label="منح بانتظار الاعتماد"/></section>
    <ShowMore className="need-list" items={active} limit={4} expand={location.hash.startsWith('#need-')}>{card}</ShowMore>
    {!active.length&&<Empty title="لا توجد حالات قيد الجمع الآن">تظهر هنا الحالات المنشورة في قلبي تلقائيًا.</Empty>}
    {done.length>0&&<details className="q-disclosure qalbi-done" open={location.hash.startsWith('#need-')&&done.some(r=>location.hash===`#need-${r.id}`)}><summary>اكتمل تمويلها أو أُغلقت ({done.length})</summary><div className="need-list">{done.map(card)}</div></details>}
    {suggest&&<CaseFunders match={suggest} onClose={()=>setSuggest(null)}/>}
  </Card>;
}

// A fundable project from the waiting list: funders back projects (a procedure for N patients), not single cases.
// Only the count is taken from the waiting list (the association's ERP); no patient name or file reaches the radar.
const waitingProjectTypes=['جراحة القلب','القسطرة','العيادة الاستشارية','كفالة الحالات العلاجية','الحالات الطارئة'];
const waitingProjectGroups=['','الأطفال','كبار السن'];
function waitingProjectBody(f,today=new Date().toISOString().slice(0,10)) {
  const count=Number(f.caseCount),cost=f.costPerCase===''||f.costPerCase==null?null:Number(f.costPerCase),group=f.group?` ${f.group==='الأطفال'?'للأطفال':'لكبار السن'}`:'';
  const name=`مشروع ${f.type}${group} — ${count} حالة`;
  const body={name,category:f.type,caseCount:String(count),unit:'ريال سعودي',
    targetBeneficiaries:`${count} حالة${group?` من فئة ${f.group}`:''} مسجلة في قائمة الانتظار لدى الجمعية (نظام ERP)، حسب العدد في ${f.countCheckedAt}.`,
    projectSummary:`مشروع لتغطية تكاليف ${f.type}${group} لعدد ${count} من المرضى المسجلين في قائمة الانتظار لدى جمعية قلبي.`,
    notes:`أنشئ من قائمة الانتظار في ${today}. مصدر العدد: ${f.countSource||'قائمة الانتظار في نظام ERP'} بتاريخ ${f.countCheckedAt}. لا تتضمن السجلات أسماء المرضى أو بياناتهم.`};
  if(cost!==null){body.costPerCase=String(cost);body.costSource=f.costSource;body.costSourceCheckedAt=f.costSourceCheckedAt;body.requiredAmount=String(Math.round(cost*count*100)/100);body.budgetBreakdown=`${countLabel(count,'حالة')} × ${cost.toLocaleString('en-US')} ريال للحالة = ${(cost*count).toLocaleString('en-US')} ريال.`;}
  return body;
}
function WaitingListProject({mutate,reloadWorkspace,onClose,onCreated}) {
  const [f,setF]=useState({type:waitingProjectTypes[0],group:'',caseCount:'',countCheckedAt:new Date().toISOString().slice(0,10),countSource:'قائمة الانتظار في نظام ERP',costPerCase:'',costSource:'',costSourceCheckedAt:''}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const set=key=>e=>setF(v=>({...v,[key]:e.target.value}));
  const count=Number(f.caseCount),validCount=Number.isInteger(count)&&count>0,hasCost=f.costPerCase!=='',preview=validCount?waitingProjectBody(f):null;
  const submit=async e=>{e.preventDefault();setError('');
    if(!validCount)return setError('أدخل عدد الحالات عددًا صحيحًا أكبر من صفر.');
    if(hasCost&&!(Number(f.costPerCase)>0&&f.costSource.trim()&&f.costSourceCheckedAt))return setError('تكلفة الحالة تحتاج مصدر التكلفة وتاريخ التحقق، أو اتركها فارغة.');
    setBusy(true);try{const created=await mutate('/api/needs','POST',waitingProjectBody(f));await reloadWorkspace();onCreated?.(created);}catch(err){setError(err.message);}finally{setBusy(false);}};
  return <Modal title="مشروع من قائمة الانتظار" onClose={onClose}><form className="form-grid" onSubmit={submit}>
    <Notice tone="green">الجهات المانحة تدعم مشروعًا لا حالة منفردة. اختر نوع المشروع واكتب عدد الحالات من قائمة الانتظار، فيُنشأ مشروع جاهز تكمل بياناته. يُنقل العدد فقط، دون أسماء المرضى أو بياناتهم.</Notice>
    <FormField label="نوع المشروع" name="type"><select name="type" value={f.type} onChange={set('type')}>{waitingProjectTypes.map(t=><option key={t}>{t}</option>)}</select></FormField>
    <FormField label="الفئة (اختياري)" name="group"><select name="group" value={f.group} onChange={set('group')}>{waitingProjectGroups.map(g=><option key={g} value={g}>{g||'كل الفئات'}</option>)}</select></FormField>
    <FormField label="عدد الحالات في قائمة الانتظار" name="caseCount"><input name="caseCount" type="number" min="1" step="1" inputMode="numeric" value={f.caseCount} onChange={set('caseCount')} required/></FormField>
    <FormField label="تاريخ أخذ العدد من القائمة" name="countCheckedAt"><input name="countCheckedAt" type="date" value={f.countCheckedAt} onChange={set('countCheckedAt')} required/></FormField>
    <FormField label="مصدر العدد" name="countSource"><input name="countSource" value={f.countSource} onChange={set('countSource')}/></FormField>
    <FormField label="تكلفة الحالة الواحدة (اختياري)" name="costPerCase"><input name="costPerCase" type="number" min="0" step="0.01" value={f.costPerCase} onChange={set('costPerCase')} placeholder="اتركها فارغة إن لم يتوفر تسعير موثق"/></FormField>
    {hasCost&&<><FormField label="مصدر تكلفة الحالة" name="costSource"><input name="costSource" value={f.costSource} onChange={set('costSource')} placeholder="عرض سعر أو عقد مع مقدم الخدمة" required/></FormField><FormField label="تاريخ التحقق من التكلفة" name="costSourceCheckedAt"><input name="costSourceCheckedAt" type="date" value={f.costSourceCheckedAt} onChange={set('costSourceCheckedAt')} required/></FormField></>}
    {preview&&<div className="waiting-preview" aria-live="polite"><strong>{preview.name}</strong>{preview.requiredAmount?<span>المطلوب: {Number(preview.requiredAmount).toLocaleString('en-US')} ريال ({preview.budgetBreakdown})</span>:<span>المبلغ المطلوب يُضاف عند توفر تكلفة موثقة للحالة.</span>}</div>}
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions"><Button type="button" onClick={onClose}>إلغاء</Button><Button type="submit" variant="primary" disabled={busy}>{busy?'جارٍ الإنشاء…':'إنشاء المشروع'}</Button></div>
  </form></Modal>;
}
function Needs({workspace,mutate,reloadWorkspace}) {
  const [giftLinks,setGiftLinks]=useState({});useEffect(()=>{api('/api/gifts').then(r=>setGiftLinks(r.summary?.byNeed||{})).catch(()=>{});},[workspace.needs?.length]);
  const [waiting,setWaiting]=useState(false),[modal,setModal]=useState(null),[error,setError]=useState(''),[importBusy,setImportBusy]=useState(false),[importMessage,setImportMessage]=useState(''),[taskBusy,setTaskBusy]=useState(''),records=workspace.needs||[],tasks=workspace.tasks||[];
  const existingNames=new Set(records.map(r=>String(r.name||'').trim().toLocaleLowerCase('ar'))),missingStoreProjects=qalbiStoreProjectCatalog.filter(project=>!existingNames.has(project.name.toLocaleLowerCase('ar'))),storeProjects=records.filter(isQalbiStoreProject),qalbiCases=records.filter(isQalbiCase),financialRecords=records.filter(r=>!isQalbiStoreProject(r)&&!isQalbiCase(r));
  const recordsWithRequired=financialRecords.filter(hasRequiredAmountEvidence),recordsWithAvailable=financialRecords.filter(hasAvailableAmountEvidence),recordsWithCompleteFunding=financialRecords.filter(r=>hasRequiredAmountEvidence(r)&&hasAvailableAmountEvidence(r)),unverifiedFinancialCount=financialRecords.filter(r=>hasAmount(r.requiredAmount)&&!hasRequiredAmountEvidence(r)||hasAmount(r.availableAmount)&&!hasAvailableAmountEvidence(r)).length,totalRequired=recordsWithRequired.reduce((s,r)=>s+Number(r.requiredAmount),0),totalAvailable=recordsWithAvailable.reduce((s,r)=>s+Number(r.availableAmount),0),knownGap=recordsWithCompleteFunding.reduce((s,r)=>s+Math.max(0,Number(r.requiredAmount)-Number(r.availableAmount)),0),missingAvailableCount=recordsWithRequired.filter(r=>!hasAvailableAmountEvidence(r)).length;
  const save=async e=>{e.preventDefault();setError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries()),id=body.id;delete body.id;try{await mutate(id?`/api/needs/${id}`:'/api/needs',id?'PUT':'POST',body);await reloadWorkspace();setModal(null);}catch(e){setError(e.message);}};
  const remove=async id=>{if(!confirm('حذف هذا الاحتياج؟'))return;try{await api(`/api/needs/${id}`,{method:'DELETE'});await reloadWorkspace();}catch(e){alert(e.message);}};
  const importStoreProjects=async()=>{if(!missingStoreProjects.length||importBusy)return;setImportBusy(true);setImportMessage('');try{const result=await mutate('/api/needs/import-qalbi-store','POST',{});await reloadWorkspace();setImportMessage(result.added?.length?`أضيف ${result.added.length} عنصرًا من متجر قلبي. لا تُحتسب قيمتها في الفجوة المالية حتى إدخال أرقام معتمدة.`:'لا توجد عناصر جديدة؛ المشاريع المسجلة موجودة بالفعل ولم تتكرر.');}catch(e){setImportMessage(`تعذر إكمال الاستيراد: ${e.message}`);}finally{setImportBusy(false);}};
  const createReadinessTask=async r=>{const id=String(r.id),existing=tasks.find(task=>task.relatedType==='احتياج'&&String(task.relatedId)===id&&task.status!=='مكتملة');if(existing)return;const isStore=isQalbiStoreProject(r),labels={projectSummary:'وصف المشروع',targetBeneficiaries:'الفئة والعدد المستهدف',expectedImpact:'الأثر المتوقع',duration:'مدة التنفيذ',budgetBreakdown:'تفصيل الميزانية',costSource:'مصدر التكلفة الحالي',costSourceCheckedAt:'تاريخ التحقق من التكلفة',serviceProvider:'مقدم الخدمة',serviceCapacity:'الطاقة التنفيذية',projectOwner:'مسؤول التنفيذ'},missingProject=projectBriefFields.filter(key=>!String(r[key]||'').trim()).map(key=>labels[key]),missingFinance=[];if(!hasRequiredAmountEvidence(r))missingFinance.push('المبلغ المطلوب ومصدره وتاريخ التحقق');if(!hasAvailableAmountEvidence(r))missingFinance.push('المبلغ المتوفر ومصدره وتاريخ التحقق');const nextStep=isStore?'تحقق من استمرار المشروع المنشور، ثم حدّث ملف التنفيذ والمبالغ من مصدر موثق.':'استكمل ملف المشروع والمبالغ المالية من مستندات معتمدة.';setTaskBusy(id);setImportMessage('');try{const dueDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(Date.now()+7*86400000),notes=[`الخطوة: ${nextStep}`,missingProject.length?`بيانات المشروع الناقصة: ${missingProject.join('، ')}`:'بيانات المشروع مكتملة مبدئيًا.',missingFinance.length?`البيانات المالية الناقصة: ${missingFinance.join('، ')}`:'المبالغ مدخلة مع مصادر وتواريخ تحقق.',r.historicalBudgetReference?`مرجع تاريخي للمقارنة فقط (${r.historicalBudgetYear||'سنة غير محددة'}): ${r.historicalBudgetReference}؛ لا تستخدمه كميزانية أو فجوة حالية.`:'',r.historicalBudgetSource?`مصدر المرجع التاريخي: ${r.historicalBudgetSource}`:'',r.sourceUrl?`مصدر المشروع: ${r.sourceUrl}`:''].filter(Boolean).join('\n');await mutate('/api/tasks','POST',{title:`استكمل ملف المشروع: ${r.name}`.slice(0,180),relatedType:'احتياج',relatedId:id,dueDate,owner:r.projectOwner||'',status:'جديدة',notes});await reloadWorkspace();setImportMessage(`سُجلت مهمة لاستكمال «${r.name}» خلال أسبوع. ${r.projectOwner?'أُسندت إلى مسؤول تنفيذ المشروع المسجل.':'عيّن لها مسؤولًا من صفحة المهام.'}`);}catch(e){setImportMessage(`تعذر إنشاء المهمة: ${e.message}`);}finally{setTaskBusy('');}};
  const renderNeed=r=>{
    const isStore=isQalbiStoreProject(r),requiredRecorded=hasAmount(r.requiredAmount),availableRecorded=hasAmount(r.availableAmount),requiredVerified=hasRequiredAmountEvidence(r),availableVerified=hasAvailableAmountEvidence(r);
    const required=requiredVerified?Number(r.requiredAmount):null,available=availableVerified?Number(r.availableAmount):null;
    const pct=required!==null&&available!==null&&required>0?Math.min(100,Math.round(available/required*100)):required===0&&available!==null?0:null;
    const money=(value,recorded)=>value===null?(recorded?'مسجل · يحتاج مصدرًا وتاريخًا':'غير مسجل'):`${value.toLocaleString('en-US', {numberingSystem:'latn'})} ${r.unit||'ريال'}`;
      const linkedTask=tasks.find(task=>task.relatedType==='احتياج'&&String(task.relatedId)===String(r.id)&&task.status!=='مكتملة'),missingFinance=!requiredVerified||!availableVerified,needsReadiness=isStore||missingFinance||projectBriefScore(r)<projectBriefFields.length;
    return <article id={`need-${r.id}`} className="need-card" key={r.id}><div className="record-heading"><div><h3>{r.name}</h3><p>{r.category||'احتياج صحي'}</p></div>{isStore?<Tag tone="amber">مشروع متجر · يتطلب تأكيدًا</Tag>:pct===null?<Tag tone="amber">بيانات التمويل غير مكتملة</Tag>:<span className="coverage-heart"><MiniHeart level={pct/100}/><strong className="coverage">{pct}% مغطى</strong></span>}</div>
      {isStore?null:<><div className="amount-row"><span>المطلوب <strong>{money(required,requiredRecorded)}</strong></span><span>المتوفر المؤكد <strong>{money(available,availableRecorded)}</strong></span><span>الفجوة <strong>{required!==null&&available!==null?money(Math.max(0,required-available),true):'غير محسوبة'}</strong></span></div>{pct!==null&&<div className="progress"><span style={{width:`${pct}%`}}/></div>}{giftLinks[String(r.id)]?.received>0&&<small className="funding-data-note gift-link">تبرعات مقيدة لهذا الاحتياج: <strong>{sar(giftLinks[String(r.id)].received)}</strong> من {giftLinks[String(r.id)].sources} {giftLinks[String(r.id)].sources===1?'تبرع':'تبرعات'} · <a href="/gifts.html">التفاصيل</a></small>}</>}
      <Tag tone={projectBriefScore(r)===projectBriefFields.length?"green":"amber"}>بيانات المشروع {projectBriefScore(r)}/{projectBriefFields.length} · اكتمال مبدئي</Tag>{!isStore&&r.sourceStatus&&<Notice tone="amber"><strong>سجل يحتاج مراجعة:</strong> {r.sourceStatus}. لا تعتمد بياناته قبل مراجعتها من فريق قلبي.</Notice>}{(projectBriefScore(r)>0||r.availableAmountSource||r.availableAmountCheckedAt||r.historicalBudgetReference||r.notes)&&<details className="q-disclosure need-more"><summary>التفاصيل</summary>{(projectBriefScore(r)>0||r.availableAmountSource||r.availableAmountCheckedAt)&&<div className="detail-grid need-project-details">{[["ملخص المشروع",r.projectSummary],["المستفيدون",r.targetBeneficiaries],["الأثر المتوقع",r.expectedImpact],["مدة التنفيذ",r.duration],["تفصيل الميزانية الحالي",r.budgetBreakdown],["مصدر تقدير التكلفة الحالي",r.costSource],["تاريخ التحقق من التكلفة",r.costSourceCheckedAt&&formatDate(r.costSourceCheckedAt)],["مصدر المبلغ المتوفر",r.availableAmountSource],["تاريخ التحقق من المتوفر",r.availableAmountCheckedAt&&formatDate(r.availableAmountCheckedAt)],["مزود الخدمة",r.serviceProvider],["الطاقة المتاحة",r.serviceCapacity],["مسؤول التنفيذ",r.projectOwner]].filter(([,value])=>value).map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>}{r.historicalBudgetReference&&<Notice tone="amber"><strong>مرجع تاريخي للمقارنة فقط · {r.historicalBudgetYear||'السنة غير محددة'}</strong><br/>{r.historicalBudgetReference}{r.historicalBudgetSource&&<> · <a href={r.historicalBudgetSource} target="_blank" rel="noopener noreferrer">فتح مصدر الميزانية التاريخية <Icon name="external" size={13}/></a></>}<br/><small>لا يدخل هذا المرجع في المبلغ المطلوب أو المتوفر أو فجوة التمويل الحالية.</small></Notice>}{r.notes&&<p className="record-notes">{r.notes}</p>}</details>}{isStore&&<p className="record-notes">حالة المصدر: {r.sourceStatus} · آخر رصد {formatDate(r.sourceCheckedAt)} · <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer">فتح متجر قلبي <Icon name="external" size={13}/></a></p>}<div className="record-actions"><Button onClick={()=>setModal(r)}>تعديل</Button>{needsReadiness&&(linkedTask?<div className="linked-task-action"><a className="button secondary" href={`/tasks.html#task-${encodeURIComponent(linkedTask.id)}`}>فتح مهمة استكمال الملف</a><small>{formatDate(linkedTask.dueDate)} · {linkedTask.owner||'مسؤول غير محدد'}</small></div>:<Button variant="secondary" disabled={taskBusy===String(r.id)} onClick={()=>createReadinessTask(r)}>{taskBusy===String(r.id)?'جارٍ التسجيل…':'مهمة استكمال الملف'}</Button>)}<RowMenu><Button variant="danger" onClick={()=>remove(r.id)}>حذف</Button></RowMenu></div></article>;
  };
  return <><PageTitle title="مشاريع قلبي والاحتياجات" description="مشاريع الجمعية المنشورة، والاحتياجات المالية، والفجوة المسندة بمصادر." action={<div className="action-group">{missingStoreProjects.length>0&&<Button variant="secondary" disabled={importBusy} onClick={importStoreProjects}><Icon name="document" size={17}/> {importBusy?'جارٍ الاستيراد…':`استيراد مشاريع المتجر (${missingStoreProjects.length})`}</Button>}<Button variant="secondary" onClick={()=>setWaiting(true)}><QIcon name="cases" size={17}/> مشروع من قائمة الانتظار</Button><Button variant="primary" onClick={()=>setModal({})}><Icon name="plus" size={17}/> احتياج جديد</Button></div>}/>{waiting&&<WaitingListProject mutate={mutate} reloadWorkspace={reloadWorkspace} onClose={()=>setWaiting(false)} onCreated={created=>{setWaiting(false);setImportMessage(`أضيف «${created?.name||'المشروع'}». أكمل وصفه ومدته ومزود الخدمة من «تعديل» قبل استخدامه في طلب.`);if(created?.id)setTimeout(()=>document.getElementById(`need-${created.id}`)?.scrollIntoView({behavior:'smooth',block:'center'}),300);}}/>}<details className="q-howto"><summary><b>كيف تُحسب الأرقام؟</b><span>بمصدر وتاريخ تحقق فقط</span></summary><ul><li>عناصر المتجر تُعرض كما ظهرت عند آخر رصد، وتحتاج تأكيد استمرارها ومبالغها من الفريق.</li><li>لا تُستخدم مبالغ تقديرية.</li><li>لا تدخل أي قيمة في الإجمالي أو الفجوة دون تسجيل مصدرها وتاريخ التحقق.</li></ul></details>{importMessage&&<Notice tone={importMessage.startsWith('أضيف')?'green':'amber'}>{importMessage}</Notice>}{unverifiedFinancialCount>0&&<Notice tone="amber">{countLabel(unverifiedFinancialCount,'سجل مالي')} بمبلغ دون مصدر وتاريخ تحقق مكتمل؛ لا تدخل هذه القيم في الإجماليات حتى توثيقها.</Notice>}<section className="q-figures four q-money-figures" aria-label="ملخص الاحتياجات"><FigureTile value={financialRecords.length} label="الاحتياجات المالية"/><FigureTile value={recordsWithRequired.length?totalRequired.toLocaleString('en-US', {numberingSystem:'latn'}):'غير مسجل'} unit={recordsWithRequired.length?'ريال':''} label="المطلوب الموثق" title="المطلوب بمصدر وتاريخ" note={`${recordsWithRequired.length} من ${countLabel(financialRecords.length,'مشروع',true)}`}/><FigureTile value={recordsWithAvailable.length?totalAvailable.toLocaleString('en-US', {numberingSystem:'latn'}):'غير مسجل'} unit={recordsWithAvailable.length?'ريال':''} label="المتوفر الموثق" title="المتوفر بمصدر وتاريخ" note={missingAvailableCount?`${missingAvailableCount} يحتاج توثيقًا`:undefined}/><FigureTile value={recordsWithCompleteFunding.length?knownGap.toLocaleString('en-US', {numberingSystem:'latn'}):'غير محسوبة'} unit={recordsWithCompleteFunding.length?'ريال':''} label="الفجوة المسندة" title={recordsWithCompleteFunding.length?`${countLabel(recordsWithCompleteFunding.length,'مشروع مكتمل')} المصدر والتاريخ للمبلغين`:'أدخل المطلوب والمتوفر مع مصدر وتاريخ لكل منهما'} note={recordsWithCompleteFunding.length?`${countLabel(recordsWithCompleteFunding.length,'مشروع مكتمل')}`:undefined}/></section><QalbiCases cases={qalbiCases} onEdit={r=>{setError('');setModal(r);}} reloadWorkspace={reloadWorkspace}/>{storeProjects.length>0&&<Card title="مشاريع وقنوات متجر قلبي" description={`${countLabel(storeProjects.length,'عنصر رُصد')} في المتجر · المبالغ والحالة التشغيلية تحتاج تأكيد الفريق.`}><ShowMore className="need-list" items={storeProjects} limit={3} expand={location.hash.startsWith('#need-')}>{renderNeed}</ShowMore></Card>}<Card title="الاحتياجات المالية" description="تُحتسب الأرقام في الإجماليات عند تسجيل مصدر وتاريخ تحقق لكل مبلغ؛ يلزم اعتماد الجمعية قبل استخدامها في طلب أو تقرير."><ShowMore className="need-list" items={financialRecords} limit={4} expand={location.hash.startsWith('#need-')}>{renderNeed}</ShowMore>{!financialRecords.length&&<Empty title="لا توجد احتياجات مالية بعد" action={<Button onClick={()=>setModal({})}>احتياج جديد</Button>}>أضف احتياجًا ومبالغه ومصادرها وتاريخ التحقق.</Empty>}</Card>
    {modal&&isQalbiCase(modal)&&<Modal title="ملف الفريق للحالة" onClose={()=>setModal(null)}><form className="form-grid" onSubmit={save}><input type="hidden" name="id" value={modal.id}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/><Notice tone="green">العنوان والهدف والمجموع والمرحلة والموعد تأتي من قلبي ولا تُعدّل هنا. ما تكتبه أدناه يبقى للفريق ولا يُستبدل عند التحديث.</Notice><FormField label="وصف الاحتياج لطلبات التمويل" name="projectSummary"><textarea name="projectSummary" rows="3" defaultValue={modal.projectSummary||''} placeholder="دون أسماء أو تفاصيل طبية غير منشورة"/></FormField><FormField label="الفئة المستفيدة" name="targetBeneficiaries"><textarea name="targetBeneficiaries" rows="2" defaultValue={modal.targetBeneficiaries||''}/></FormField><FormField label="الأثر المتوقع" name="expectedImpact"><textarea name="expectedImpact" rows="2" defaultValue={modal.expectedImpact||''}/></FormField><FormField label="مزود الخدمة الطبية" name="serviceProvider" value={modal.serviceProvider||''}/><FormField label="مسؤول المتابعة في الفريق" name="projectOwner" value={modal.projectOwner||''}/><FormField label="ملاحظات الفريق" name="notes"><textarea name="notes" rows="3" defaultValue={modal.notes||''}/></FormField>{error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ</Button></div></form></Modal>}
    {modal&&!isQalbiCase(modal)&&<Modal title={modal.id?'تعديل الاحتياج':'احتياج صحي جديد'} onClose={()=>setModal(null)}><form className="form-grid form-wide form-prose" onSubmit={save}><input type="hidden" name="id" value={modal.id||''}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/><input type="hidden" name="sourceUrl" value={modal.sourceUrl||''}/><input type="hidden" name="sourceStatus" value={modal.sourceStatus||''}/><input type="hidden" name="sourceCheckedAt" value={modal.sourceCheckedAt||''}/><FormField label="اسم المشروع أو الاحتياج" name="name" value={modal.name||''} required/><FormField label="المجال" name="category" value={modal.category||''}/><FormField label="وصف المشروع والمشكلة الصحية" name="projectSummary" value={modal.projectSummary||''}><textarea name="projectSummary" rows="3" defaultValue={modal.projectSummary||''} placeholder="ما الذي سينفذه المشروع ولماذا؟"/></FormField><FormField label="الفئة المستفيدة والعدد المتوقع" name="targetBeneficiaries" value={modal.targetBeneficiaries||''}><textarea name="targetBeneficiaries" rows="2" defaultValue={modal.targetBeneficiaries||''} placeholder="الفئة، النطاق الجغرافي، وعدد الحالات أو المستفيدين"/></FormField><FormField label="الأثر والنتائج المتوقعة" name="expectedImpact" value={modal.expectedImpact||''}><textarea name="expectedImpact" rows="2" defaultValue={modal.expectedImpact||''}/></FormField><FormField label="مدة التنفيذ" name="duration" value={modal.duration||''} placeholder="مثال: 6 أشهر"/><FormField label="تفصيل الميزانية الحالي" name="budgetBreakdown" value={modal.budgetBreakdown||''}><textarea name="budgetBreakdown" rows="3" defaultValue={modal.budgetBreakdown||''} placeholder="بنود التكلفة وكمياتها وفق تسعير حالي موثق"/></FormField><FormField label="مصدر تقدير التكلفة الحالي" name="costSource" value={modal.costSource||''} placeholder="عرض سعر أو عقد أو سجل تكلفة حالي"/><FormField label="تاريخ التحقق من تكلفة المشروع" name="costSourceCheckedAt" type="date" value={modal.costSourceCheckedAt||''}/><FormField label="مرجع ميزانية تاريخي (للمقارنة فقط)" name="historicalBudgetReference" value={modal.historicalBudgetReference||''}><textarea name="historicalBudgetReference" rows="3" defaultValue={modal.historicalBudgetReference||''} placeholder="مثال: خطة 2025 ذكرت ميزانية مخططة؛ لا تدخلها كمبلغ مطلوب حالي"/></FormField><FormField label="سنة المرجع التاريخي" name="historicalBudgetYear" value={modal.historicalBudgetYear||''} placeholder="2025"/><FormField label="مصدر المرجع التاريخي" name="historicalBudgetSource" type="url" value={modal.historicalBudgetSource||''} placeholder="رابط الخطة أو التقرير السابق"/><FormField label="مزود الخدمة الطبية" name="serviceProvider" value={modal.serviceProvider||''} placeholder="المستشفى أو مقدم الخدمة"/><FormField label="الطاقة أو عدد الحالات الممكن تنفيذها" name="serviceCapacity" value={modal.serviceCapacity||''} placeholder="العدد والفترة، بحسب تأكيد مقدم الخدمة"/><FormField label="مسؤول التنفيذ داخل الجمعية" name="projectOwner" value={modal.projectOwner||''}/><FormField label="المبلغ المطلوب الحالي" name="requiredAmount" type="number" step="0.01" value={modal.requiredAmount??''} placeholder="يسند بمصدر التكلفة وتاريخ التحقق"/><FormField label="تكلفة الحالة الواحدة (إن كان المشروع بالحالات)" name="costPerCase" type="number" step="0.01" value={modal.costPerCase??''} placeholder="تُحسب بها الميزانية بصيغة الجهة؛ يسندها مصدر التكلفة"/><FormField label="عدد الحالات المستهدفة" name="caseCount" type="number" step="1" value={modal.caseCount??''}/><FormField label="المبلغ المتوفر الحالي" name="availableAmount" type="number" step="0.01" value={modal.availableAmount??''} placeholder="يسند بمصدر مالي مستقل وتاريخ التحقق"/><FormField label="مصدر المبلغ المتوفر" name="availableAmountSource" value={modal.availableAmountSource||''} placeholder="سجل مالي أو رصيد مشروع معتمد"/><FormField label="تاريخ التحقق من المبلغ المتوفر" name="availableAmountCheckedAt" type="date" value={modal.availableAmountCheckedAt||''}/><small className="form-hint">لا تدخل القيمة في مجموع التمويل أو فجوة المشروع إلا عند تسجيل المصدر وتاريخ التحقق لكل مبلغ. إدخالها لا يعني اعتمادها النهائي من الجمعية.</small><FormField label="الوحدة" name="unit" value={modal.unit||'ريال سعودي'}/><FormField label="ملاحظات" name="notes" value={modal.notes||''}><textarea name="notes" rows="3" defaultValue={modal.notes||''}/></FormField>{error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ الاحتياج</Button></div></form></Modal>}
  </>;
}

const partnerKinds=['متبرع أو شريك','شركة (مسؤولية اجتماعية)','منصة تبرع'];
const partnerStages=['لم يبدأ التواصل','تواصلنا','اجتماع','أُرسل العرض','قيد الدراسة لديهم','موافقة','اعتذار'];
const partnerStageTone=status=>status==='موافقة'?'green':!status||['اعتذار','لم يبدأ التواصل'].includes(status)?'muted':'teal';
const money=value=>Number(value).toLocaleString('en-US',{numberingSystem:'latn'});
function ProposalModal({partner,needs,onClose}) {
  const [needId,setNeedId]=useState(''),[letter,setLetter]=useState(null),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  useEffect(()=>{let active=true;setError('');api(`/api/partners/${partner.id}/proposal?needId=${encodeURIComponent(needId)}`).then(value=>{if(active)setLetter(value);}).catch(err=>{if(active)setError(err.message);});return()=>{active=false;};},[partner.id,needId]);
  const copy=async()=>{try{await navigator.clipboard.writeText(`${letter.subject}\n\n${letter.body}`);setCopied(true);setTimeout(()=>setCopied(false),1500);}catch{setError('تعذر النسخ؛ حدّد النص وانسخه يدويًا.');}};
  return <Modal title={`خطاب عرض · ${partner.name}`} onClose={onClose}><div className="form-grid">
    <FormField label="المشروع أو الاحتياج المعروض" name="needId"><select name="needId" value={needId} onChange={e=>setNeedId(e.target.value)}><option value="">مشروعات الجمعية عامة</option>{needs.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></FormField>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {letter&&<><FormField label="الموضوع" name="subject"><input readOnly value={letter.subject}/></FormField><FormField label="نص الخطاب" name="body"><textarea readOnly rows="14" value={letter.body}/></FormField>{letter.missing?.length>0&&<Notice>يلزم استكماله قبل الإرسال: {letter.missing.join('، ')}</Notice>}<small>{letter.note}</small></>}
    <div className="modal-actions"><Button type="button" onClick={onClose}>إغلاق</Button>{letter&&<Button type="button" variant="primary" onClick={copy}>{copied?'نُسخ':'نسخ الخطاب'}</Button>}</div>
  </div></Modal>;
}
function Partners({workspace,mutate,reloadWorkspace}) {
  const [modal,setModal]=useState(null),[proposal,setProposal]=useState(null),[query,setQuery]=useState(''),[error,setError]=useState(''),records=workspace.partners||[];
  const filtered=records.filter(r=>!query||textSearch(r,query));
  const save=async e=>{e.preventDefault();setError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries()),id=body.id;delete body.id;try{await mutate(id?`/api/partners/${id}`:'/api/partners',id?'PUT':'POST',body);await reloadWorkspace();setModal(null);}catch(e){setError(e.message);}};
  const remove=async id=>{if(!confirm('حذف سجل التواصل؟'))return;try{await api(`/api/partners/${id}`,{method:'DELETE'});await reloadWorkspace();}catch(e){alert(e.message);}};
  const stageOptions=status=>[...partnerStages,...(status&&!partnerStages.includes(status)?[status]:[])];
  return <><PageTitle title="الشركاء والمتبرعون" description="سجّل العلاقات والدعم وما يلزم للمتابعة." action={<Button variant="primary" onClick={()=>setModal({})}><Icon name="plus" size={17}/> تسجيل تواصل</Button>}/><div className="filter-panel"><SearchBox value={query} onChange={setQuery} placeholder="ابحث عن جهة أو جهة اتصال"/><span className="filter-count">{countLabel(filtered.length,'سجل')}</span></div><ShowMore className="record-list" items={filtered} limit={6}>{r=><article className="record-card" key={r.id}><div className="record-heading"><div><h3>{r.name}</h3><p>{[r.kind,r.contactName,r.contactRole].filter(Boolean).join(' · ')}</p></div><Tag tone={partnerStageTone(r.status)}>{r.status||'متابعة'}</Tag></div><div className="record-meta">{r.lastContact&&<span>آخر تواصل: {formatDate(r.lastContact)}</span>}{r.nextFollowup&&<span>المتابعة القادمة: {formatDate(r.nextFollowup)}</span>}{r.need&&<span>الاحتياج: {r.need}</span>}{(hasAmount(r.amountTarget)||hasAmount(r.amountRaised))&&<span>المجموع: {hasAmount(r.amountRaised)?`${money(r.amountRaised)} ريال (تحقق ${formatDate(r.raisedCheckedAt)})`:'غير مسجل'}{hasAmount(r.amountTarget)?` من ${money(r.amountTarget)} ريال`:''}</span>}</div>{(r.provided||r.notes)&&(String(r.provided||r.notes).length>90?<details className="q-disclosure"><summary>التفاصيل</summary><p className="record-notes">{r.provided||r.notes}</p></details>:<p className="record-notes">{r.provided||r.notes}</p>)}<div className="record-actions">{r.listingUrl&&<a className="inline-link" href={r.listingUrl} target="_blank" rel="noopener noreferrer">صفحة الإدراج <Icon name="external" size={13}/></a>}{r.kind!=='منصة تبرع'&&<Button onClick={()=>setProposal(r)}>خطاب عرض</Button>}<Button onClick={()=>setModal(r)}>تعديل</Button><RowMenu><Button variant="danger" onClick={()=>remove(r.id)}>حذف</Button></RowMenu></div></article>}</ShowMore>{!filtered.length&&(records.length?<Empty title="لا نتائج مطابقة" action={<Button onClick={()=>setQuery('')}>مسح البحث</Button>}>جرّب اسمًا آخر.</Empty>:<Empty title="لا توجد علاقات مسجلة" action={<Button onClick={()=>setModal({})}>تسجيل تواصل</Button>}>أضف أول تواصل لبدء السجل.</Empty>)}
    {proposal&&<ProposalModal partner={proposal} needs={workspace.needs||[]} onClose={()=>setProposal(null)}/>}
    {modal&&<Modal title={modal.id?'تعديل سجل التواصل':'تسجيل علاقة أو تواصل'} onClose={()=>setModal(null)}><form className="form-grid form-wide" onSubmit={save}><input type="hidden" name="id" value={modal.id||''}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/><FormField label="اسم الجهة أو الشريك" name="name" value={modal.name||''} required/><FormField label="نوع العلاقة" name="kind"><select name="kind" defaultValue={modal.kind||partnerKinds[0]}>{partnerKinds.map(k=><option key={k}>{k}</option>)}</select></FormField><FormField label="مرحلة التواصل" name="status"><select name="status" defaultValue={modal.status||partnerStages[0]}>{stageOptions(modal.status).map(k=><option key={k}>{k}</option>)}</select></FormField><FormField label="اسم جهة الاتصال" name="contactName" value={modal.contactName||''}/><FormField label="الإدارة / المنصب" name="contactRole" value={modal.contactRole||''}/><FormField label="قناة التواصل" name="channel" value={modal.channel||''}/><FormField label="آخر تواصل" name="lastContact" type="date" value={modal.lastContact||''}/><FormField label="موعد المتابعة" name="nextFollowup" type="date" value={modal.nextFollowup||''}/><FormField label="الاحتياج المرتبط" name="need" value={modal.need||''}/><FormField label="رابط صفحة الإدراج (للمنصات)" name="listingUrl" type="url" value={modal.listingUrl||''}/><FormField label="المبلغ المستهدف (ريال)" name="amountTarget" type="number" value={modal.amountTarget??''}/><FormField label="المبلغ المجموع (ريال)" name="amountRaised" type="number" value={modal.amountRaised??''}/><FormField label="تاريخ التحقق من المبلغ المجموع" name="raisedCheckedAt" type="date" value={modal.raisedCheckedAt||''}/><FormField label="ما قُدّم أو نتيجة التواصل" name="provided" value={modal.provided||''}><textarea name="provided" rows="3" defaultValue={modal.provided||''}/></FormField><FormField label="ملاحظات" name="notes" value={modal.notes||''}><textarea name="notes" rows="3" defaultValue={modal.notes||''}/></FormField>{error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button type="submit" variant="primary">حفظ السجل</Button></div></form></Modal>}
  </>;
}

// Restricted donations: each gift keeps the donor's condition (a need, a purpose such as القسطرة or الرواتب, or none)
// and shows where its money went. Totals come from the server (lib/gifts.js) so the page never does its own sums.
const giftPurposes=['جراحة القلب','القسطرة','العيادة الاستشارية','الأطفال','كبار السن','الحالات الطارئة','كفالة الحالات','الرواتب والتشغيل','الأدوية والمستلزمات','النقل والإقامة للمرضى'];
const giftMoney=n=>Number(n||0).toLocaleString('en-US',{maximumFractionDigits:2}),sar=n=>`${giftMoney(n)} ريال`;
function giftRestrictionLabel(g,needById) { return g.restriction==='احتياج'?`مخصص لـ «${needById[g.needId]?.name||'احتياج محذوف'}»`:g.restriction==='فئة'?`مقيد بـ «${g.purpose}»`:'غير مقيد'; }
function Gifts({workspace,partnersOnly,reloadWorkspace}) {
  const [state,setState]=useState(null),[modal,setModal]=useState(null),[alloc,setAlloc]=useState(null),[error,setError]=useState(''),[restriction,setRestriction]=useState('عام'),[needChoice,setNeedChoice]=useState(''),[query,setQuery]=useState('');
  const needs=workspace.needs||[],partners=workspace.partners||[],needById=Object.fromEntries(needs.map(n=>[String(n.id),n]));
  const [link,loadLink]=useQalbiLink(),grantById=Object.fromEntries((link?.grants||[]).map(g=>[g.radar_id,g]));
  const grantChip=id=>{const g=grantById[id];return g?<Chip tone={g.tone} title={g.error||g.label}>{g.label}</Chip>:null;};
  const load=async()=>{try{setState(await api('/api/gifts'));}catch(e){setState({error:e.message});}loadLink();};
  useEffect(()=>{load();},[]);
  const open=g=>{setError('');setRestriction(g?.restriction||'عام');setNeedChoice(g?.needId||'');setModal(g||{});};
  const save=async e=>{e.preventDefault();setError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries()),id=body.id;delete body.id;
    if(body.needId==='__new'){body.newNeed={name:body.newNeedName,category:body.newNeedCategory,requiredAmount:body.newNeedRequired};body.needId='';}
    delete body.newNeedName;delete body.newNeedCategory;delete body.newNeedRequired;
    try{await api(id?`/api/gifts/${id}`:'/api/gifts',{method:id?'PUT':'POST',body:JSON.stringify(body)});setModal(null);await Promise.all([load(),reloadWorkspace()]);}catch(e){setError(e.message);}};
  const saveAlloc=async e=>{e.preventDefault();setError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries());body.purposeConfirmed=body.purposeConfirmed==='on';
    try{await api(`/api/gifts/${alloc.id}/allocations`,{method:'POST',body:JSON.stringify(body)});setAlloc(null);await load();}catch(e){setError(e.message);}};
  const [actionError,setActionError]=useState('');
  const unalloc=async(g,a)=>{if(!confirm(`إلغاء تخصيص ${sar(a.amount)} لـ «${needById[a.needId]?.name||'احتياج'}»؟ يعود المبلغ رصيدًا في التبرع.`))return;setActionError('');try{await api(`/api/gifts/${g.id}/allocations/${a.id}`,{method:'DELETE'});await load();}catch(e){setActionError(e.message);}};
  const remove=async g=>{if(!confirm('حذف سجل هذا التبرع؟ تُلغى تخصيصاته معه.'))return;setActionError('');try{await api(`/api/gifts/${g.id}`,{method:'DELETE'});await Promise.all([load(),reloadWorkspace()]);}catch(e){setActionError(e.message);}};
  if(!state)return <Skeleton/>;
  if(state.error)return <Notice tone="red">تعذر تحميل التبرعات: {state.error}</Notice>;
  const {gifts=[],summary}=state,t=summary.totals,list=gifts.filter(g=>!query||`${g.donorName} ${g.reference} ${g.purpose} ${needById[g.needId]?.name||''} ${g.notes}`.includes(query));
  const left=g=>g.restriction==='احتياج'?0:Math.round((g.amount-(g.allocations||[]).reduce((s,a)=>s+a.amount,0))*100)/100;
  return <><PageTitle title="التبرعات المقيدة" description="كل تبرع وشرط متبرعه." action={<Button variant="primary" onClick={()=>open(null)}><Icon name="plus" size={17}/> تسجيل تبرع</Button>}/>
    <section className="q-figures four q-money-figures" aria-label="ملخص الأرصدة"><FigureTile value={giftMoney(t.received)} unit="ريال" label="المستلم" note={`مخصص منه ${sar(t.allocated)}`}/><FigureTile value={giftMoney(t.restrictedLeft)} unit="ريال" label="مقيد لم يخصص" title="مقيد بفئة ولم يخصص: محجوز لشرط المتبرع"/><FigureTile value={giftMoney(t.unrestrictedLeft)} unit="ريال" label="عام لم يخصص" title="عام ولم يخصص: يخصصه الفريق لأي احتياج"/><FigureTile value={giftMoney(t.pledged)} unit="ريال" label="متعهد به" title="متعهد به: لا يحتسب حتى يستلم"/></section>
    {summary.purposes.length>0&&<Card title="أرصدة الفئات وبنود الصرف" description="ما اشترطه المتبرعون لكل فئة أو بند، وما خصص منه، وما بقي محجوزًا له."><div className="compact-list">{summary.purposes.map(p=><div className="compact-row" key={p.purpose}><span className="coverage-heart"><MiniHeart level={p.received?p.allocated/p.received:0} size={26}/></span><div><strong>{p.purpose}</strong><small>{countLabel(p.gifts,'تبرع')} · خصص {sar(p.allocated)} من {sar(p.received)}</small></div><Tag tone={p.left>0?'amber':'green'}>متبقٍ {sar(p.left)}</Tag></div>)}</div></Card>}
    {actionError&&<div role="alert"><Notice tone="red">{actionError}</Notice></div>}
    {(gifts.length>0||query)&&<div className="filter-panel"><SearchBox value={query} onChange={setQuery} placeholder="ابحث باسم المتبرع أو المرجع أو الاحتياج"/><span className="filter-count">{countLabel(list.length,'تبرع')}</span></div>}
    <ShowMore className="record-list" items={list} limit={6}>{g=><article className="record-card" key={g.id}><div className="record-heading"><div><h3>{sar(g.amount)} · {g.donorName||'متبرع لم يذكر اسمه'}</h3><p>{giftRestrictionLabel(g,needById)}{g.reference?` · مرجع ${g.reference}`:''}</p>{g.restriction==='احتياج'&&grantChip(`g-${g.id}`)}</div><Tag tone={g.status==='مستلم'?'green':'amber'}>{g.status==='مستلم'?`مستلم ${formatDate(g.receivedAt)}`:'متعهد به'}</Tag></div>
      {g.restriction!=='احتياج'&&g.status==='مستلم'&&<div className="record-meta"><span>غير مخصص: <strong>{sar(left(g))}</strong></span>{(g.allocations||[]).map(a=><span key={a.id}>{sar(a.amount)} ← {needById[a.needId]?.name||'احتياج محذوف'} {grantChip(`a-${a.id}`)} <button type="button" className="inline-link" onClick={()=>unalloc(g,a)} aria-label={`إلغاء تخصيص ${sar(a.amount)}`}>إلغاء</button></span>)}</div>}
      {g.notes&&<p className="record-notes">{g.notes}</p>}
      <div className="record-actions">{g.restriction!=='احتياج'&&g.status==='مستلم'&&left(g)>0&&<Button variant="primary" onClick={()=>{setError('');setAlloc(g);}}>تخصيص لاحتياج</Button>}<Button onClick={()=>open(g)}>تعديل</Button><RowMenu><Button variant="danger" onClick={()=>remove(g)}>حذف</Button></RowMenu></div></article>}</ShowMore>
      {!list.length&&(gifts.length?<Empty title="لا نتائج مطابقة" action={<Button onClick={()=>setQuery('')}>مسح البحث</Button>}>جرّب اسمًا أو مرجعًا آخر.</Empty>:<Empty title="لم يُسجّل تبرع بعد" action={<Button onClick={()=>open(null)}>تسجيل أول تبرع</Button>}>سجّل التبرع مع شرط المتبرع ليتابعه الفريق حتى يُصرف فيما أراده.</Empty>)}
    {modal&&<Modal title={modal.id?'تعديل التبرع':'تسجيل تبرع وشرطه'} onClose={()=>setModal(null)}><form className="form-grid" onSubmit={save}><input type="hidden" name="id" value={modal.id||''}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/>
      <FormField label="المبلغ (ريال)" name="amount" value={modal.amount??''} required/><FormField label="اسم المتبرع (اختياري)" name="donorName" value={modal.donorName||''}/>
      <FormField label="الحالة" name="status"><select name="status" defaultValue={modal.status||'مستلم'}><option>مستلم</option><option>متعهد به</option></select></FormField><FormField label="تاريخ الاستلام" name="receivedAt" type="date" value={modal.id?(modal.receivedAt||''):(modal.receivedAt||today())}/>
      <FormField label="مرجع الإيصال أو التحويل" name="reference" value={modal.reference||''}/>{partners.length>0&&<FormField label="الشريك المرتبط (اختياري)" name="partnerId"><select name="partnerId" defaultValue={modal.partnerId||''}><option value="">—</option>{partners.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></FormField>}
      <FormField label="شرط المتبرع" name="restriction"><select name="restriction" value={restriction} onChange={e=>setRestriction(e.target.value)} disabled={Boolean(modal.allocations?.length)}><option value="عام">عام: يخصصه الفريق</option><option value="فئة">فئة أو بند صرف (قسطرة، أطفال، رواتب…)</option><option value="احتياج">احتياج أو مشروع محدد</option></select>{modal.allocations?.length>0&&<input type="hidden" name="restriction" value={restriction}/>}</FormField>
      {restriction==='فئة'&&<FormField label="الفئة أو بند الصرف" name="purpose"><input name="purpose" list="gift-purposes" defaultValue={modal.purpose||''} required placeholder="اختر أو اكتب"/><datalist id="gift-purposes">{giftPurposes.map(x=><option key={x} value={x}/>)}</datalist></FormField>}
      {restriction==='احتياج'&&<FormField label="الاحتياج" name="needId"><select name="needId" value={needChoice} onChange={e=>setNeedChoice(e.target.value)} required><option value="" disabled>اختر</option>{needs.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}<option value="__new">+ احتياج جديد بالتفاصيل…</option></select></FormField>}
      {restriction==='احتياج'&&needChoice==='__new'&&<><FormField label="اسم الاحتياج الجديد" name="newNeedName" required/><FormField label="المجال" name="newNeedCategory" placeholder="مثل: القسطرة"/><FormField label="المبلغ المطلوب (اختياري)" name="newNeedRequired"/></>}
      <FormField label="ملاحظات وشرط المتبرع بنصه" name="notes"><textarea name="notes" rows="3" defaultValue={modal.notes||''} placeholder="مثل: «تبرعي كله للقسطرة»"/></FormField>
      {error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button variant="primary" type="submit">حفظ</Button></div></form></Modal>}
    {alloc&&<Modal title="تخصيص من التبرع لاحتياج" onClose={()=>setAlloc(null)}><form className="form-grid" onSubmit={saveAlloc}>
      <p className="form-error" style={{color:'var(--muted)'}}>المتبقي غير المخصص: {sar(left(alloc))}{alloc.restriction==='فئة'?` · مقيد بـ «${alloc.purpose}»`:''}</p>
      <FormField label="الاحتياج" name="needId"><select name="needId" required defaultValue=""><option value="" disabled>اختر</option>{needs.map(n=><option key={n.id} value={n.id}>{n.name}{isQalbiCase(n)?' · حالة في قلبي':n.category?` · ${n.category}`:''}</option>)}</select></FormField><FormField label="المبلغ (ريال)" name="amount" value={left(alloc)} required/>
      {link?.on&&<small className="form-hint">التخصيص لحالة في قلبي يُرسل إليها منحةً بانتظار اعتماد الإدارة، ولا يُحتسب في تقدّم الحالة قبل الاعتماد.</small>}
      {alloc.restriction==='فئة'&&<label className="form-field" style={{gridColumn:'1/-1',flexDirection:'row'}}><span><input type="checkbox" name="purposeConfirmed"/> أؤكد أن هذا الاحتياج يخدم «{alloc.purpose}» كما اشترط المتبرع</span></label>}
      {error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setAlloc(null)}>إلغاء</Button><Button variant="primary" type="submit">تخصيص</Button></div></form></Modal>}
  </>;
}

const qalbiDocumentTypes=['ترخيص الجمعية','تصريح التبرعات الإلكتروني','تصريح التبرعات الإلكتروني للمتجر','اللائحة الأساسية','القوائم المالية المعتمدة','الموازنة التقديرية','شهادة الآيبان','الملف التعريفي للجمعية','مذكرة المشروع','مؤشرات الأثر وبيانات المستفيدين','قرار مجلس الإدارة أو التفويض'];
const qalbiDocumentCategories=[...qalbiDocumentTypes,'التقرير السنوي','الإفصاح السنوي','حساب الزكاة المخصص','الخطة الاستراتيجية','الخطة التشغيلية','الهيكل التنظيمي','موافقة فرع أو مكتب','لائحة أو سياسة','وثيقة أخرى'];
function documentCategoryOf(doc) { const category=String(doc?.category||''),scope=`${doc?.displayName||''} ${doc?.url||''}`;if(/تصريح.{0,40}تبرعات|ترخيص.{0,40}تبرعات|التبرعات الإلكتروني/.test(category)){return /qalbi-store|المتجر/i.test(scope)?'تصريح التبرعات الإلكتروني للمتجر':'تصريح التبرعات الإلكتروني';}return category; }
function latestDocumentByCategory(documents) {
  return Object.fromEntries(qalbiDocumentTypes.map(type=>[type,documents.filter(doc=>documentCategoryOf(doc)===type).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')))[0]]));
}
function isCurrentReadyDocument(doc) {
  return doc?.status==='جاهز'&&Boolean(doc.url||doc.file)&&(!doc.expiresAt||doc.expiresAt>=today());
}
function documentReadinessState(doc) {
  if(!doc)return 'غير مسجل';
  if(doc.status==='غير متوفر')return 'غير متوفر';
  if(doc.expiresAt&&doc.expiresAt<today())return 'منتهي';
  if(isCurrentReadyDocument(doc))return 'جاهز';
  if(doc.status==='جاهز'&&!doc.url&&!doc.file)return 'رابط الملف غير مسجل';
  return doc.status||'غير محدد';
}
async function uploadDocumentFile(id,file){
  clearApiCache();const response=await fetch(`/api/documents/${id}/file`,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file,credentials:'same-origin'});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload.error||'تعذّر رفع الملف.');
  return payload;
}
function DocumentFileControl({doc,onUploaded}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const change=async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;setBusy(true);setError('');try{await uploadDocumentFile(doc.id,file);await onUploaded();}catch(err){setError(err.message);}finally{setBusy(false);}};
  return <>{doc.file&&<a className="inline-link" href={`/api/documents/${doc.id}/file`}>تنزيل الملف المرفوع · {doc.file.name} <Icon name="external" size={13}/></a>}<label className="button secondary">{busy?'جارٍ الرفع…':doc.file?'استبدال الملف':'رفع الملف'}<input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" onChange={change} disabled={busy} hidden/></label>{error&&<small className="form-error" role="alert">{error}</small>}</>;
}
function documentReadinessTone(state) {
  return state==='جاهز'?'green':state==='منتهي'?'red':state==='قيد التحديث'||state==='رابط الملف غير مسجل'?'amber':'muted';
}
const grantDocumentMatchers=[
  ['تصريح التبرعات الإلكتروني للمتجر',/تصريح.{0,50}(?:المتجر|متجر)|ترخيص.{0,50}(?:المتجر|متجر)|qalbi-store/i],
  ['تصريح التبرعات الإلكتروني',/تصريح.{0,40}تبرعات|ترخيص.{0,40}تبرعات|التبرعات الإلكتروني/],
  ['ترخيص الجمعية',/ترخيص|رخصة|شهادة تسجيل/],
  ['اللائحة الأساسية',/اللائحة الأساسية|النظام الأساسي/],
  ['القوائم المالية المعتمدة',/قوائم مالية|القوائم المالية|ميزانية مدققة|مراجع قانوني|مدقق حسابات/],
  ['التقرير السنوي',/التقرير السنوي|تقارير إنجاز|تقرير الإنجاز/],
  ['الإفصاح السنوي',/إفصاح سنوي|الإفصاح السنوي|إفصاح عام|الإفصاح العام/],
  ['حساب الزكاة المخصص',/حساب مخصص للزكاة|حساب الزكاة|الزكاة/],
  ['الموازنة التقديرية',/الموازنة التقديرية|ميزانية تقديرية|موازنة المشروع|تكلفة المشروع/],
  ['شهادة الآيبان',/آيبان|iban|شهادة الحساب البنكي/],
  ['الملف التعريفي للجمعية',/ملف تعريفي|نبذة عن الجمعية|تعريف بالجمعية/],
  ['مذكرة المشروع',/مذكرة المشروع|مقترح المشروع|مقترح مشروع|خطة المشروع|وصف المشروع/],
  ['مؤشرات الأثر وبيانات المستفيدين',/مؤشرات الأثر|قياس الأثر|خطة قياس الأثر|بيانات المستفيدين|الفئات المستفيدة|عدد المستفيدين/],
  ['قرار مجلس الإدارة أو التفويض',/قرار مجلس الإدارة|محضر مجلس الإدارة|تفويض مجلس الإدارة|خطاب تفويض/],
  ['الخطة الاستراتيجية',/خطة استراتيجية|الخطة الاستراتيجية/],
  ['الخطة التشغيلية',/خطة تشغيلية|الخطة التشغيلية/],
  ['الهيكل التنظيمي',/هيكل تنظيمي|الهيكل الإداري|الهيكل الاداري/],
  ['موافقة فرع أو مكتب',/موافقة فتح مكتب|موافقة فرع|فتح مكتب الجمعية/],
  ['لائحة أو سياسة',/لائحة|اللوائح|سياسة|السياسات/],
];
function matchGrantRequirements(resourceLines,documents) {
  const documentsByType=latestDocumentByCategory(documents),entries=resourceLines.flatMap(value=>String(value).split(/[؛;\n•،]/).map(text=>text.trim())).filter(text=>text.length>2);
  const unique=[];
  for(const text of entries){
    if(unique.some(existing=>existing.text===text))continue;
    const match=grantDocumentMatchers.find(([,pattern])=>pattern.test(text));
    if(match){
      const [category]=match,matchingCategories=category==='التقرير السنوي'?[category,'مؤشرات الأثر وبيانات المستفيدين']:[category],docRecords=documents.filter(item=>matchingCategories.includes(documentCategoryOf(item))).sort((a,b)=>String(b.periodLabel||b.updatedAt||'').localeCompare(String(a.periodLabel||a.updatedAt||''))),doc=documentsByType[category]||docRecords[0];
      const expectedPeriods=/سنتين|سنتان|عامين|عامان/.test(text)?2:/ثلاث سنوات|ثلاثة أعوام/.test(text)?3:0;
      const recordedPeriods=new Set(docRecords.map(item=>String(item.periodLabel||'').trim()).filter(Boolean));
      const expired=doc?.expiresAt&&doc.expiresAt<today();let status=!doc?'ناقص':expired?'منتهي':isCurrentReadyDocument(doc)?'جاهز':doc.status==='قيد التحديث'?'قيد التحديث':'ناقص';
      if(expectedPeriods&&recordedPeriods.size<expectedPeriods)status='نسخ السنوات ناقصة';
      unique.push({text,category,status,tone:status==='جاهز'?'green':status==='منتهي'?'red':status==='قيد التحديث'||status==='نسخ السنوات ناقصة'?'amber':'muted',doc,docRecords,expectedPeriods});
    } else if(/مساهمة ذاتية|عمر الجمعية|نطاق جغرافي|مقر الجمعية|تكاليف تشغيلية|نسبة تمويل|حد أدنى|حد أقصى|سجل المستفيدين|الأهلية|أن تكون الجمعية|يشترط أن/.test(text)) {
      unique.push({text,status:'تحقق أهلية',tone:'amber'});
    } else {
      unique.push({text,status:'تحقق يدوي',tone:'muted'});
    }
  }
  return unique.slice(0,12);
}
function useProfile(){
  const [profile,setProfile]=useState(null),[error,setError]=useState('');
  const reload=()=>api('/api/profile').then(setProfile).catch(err=>setError(err.message));
  useEffect(()=>{reload();},[]);
  return [profile,reload,error];
}
function QalbiProfileCard({profile,reload}) {
  const [message,setMessage]=useState(''),[error,setError]=useState('');
  if(!profile)return null;
  const f=profile.facts||{};
  const save=async e=>{e.preventDefault();setError('');setMessage('');try{await api('/api/profile/facts',{method:'PUT',body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget).entries()))});await reload();setMessage('حُفظت بيانات الجمعية.');}catch(err){setError(err.message);}};
  const yesNo=(name,value)=><select name={name} defaultValue={value||''}><option value="">غير مسجل</option><option>نعم</option><option>لا</option></select>;
  const filled=['licenceStatus','licenceNote','ncnpUpdatedAt','governanceScore','governanceYear','auditedYear','vatRegistered','bankAccount','boardTermStart','foundedAt'].filter(key=>f[key]!==undefined&&f[key]!==null&&String(f[key]).trim()!=='').length;
  return <Fold id="qalbi-profile" title="بيانات الجمعية الأساسية" meta={`${filled} من 10`} description="تُستخدم لفحص أهلية قلبي لدى كل جهة. اترك ما لا تعرفه فارغًا؛ لا يُفترض شيء."><form className="form-grid" onSubmit={save}>
    <FormField label="حالة ترخيص الجمعية" name="licenceStatus"><select name="licenceStatus" defaultValue={f.licenceStatus||''}><option value="">غير مسجل</option><option>ساري</option><option>منتهٍ</option></select></FormField>
    <FormField label="ملاحظة الترخيص" name="licenceNote" value={f.licenceNote||''}/>
    <FormField label="آخر تحديث لبيانات الجمعية في بوابة المركز الوطني" name="ncnpUpdatedAt" type="date" value={f.ncnpUpdatedAt||''}/>
    <FormField label="درجة الحوكمة (%)" name="governanceScore" type="number" step="0.1" value={f.governanceScore??''}/>
    <FormField label="سنة تقييم الحوكمة" name="governanceYear" value={f.governanceYear||''}/>
    <FormField label="آخر سنة بقوائم مالية مدققة" name="auditedYear" value={f.auditedYear||''}/>
    <FormField label="مسجلة في ضريبة القيمة المضافة" name="vatRegistered">{yesNo('vatRegistered',f.vatRegistered)}</FormField>
    <FormField label="حساب بنكي باسم الجمعية" name="bankAccount">{yesNo('bankAccount',f.bankAccount)}</FormField>
    <FormField label="بداية دورة مجلس الإدارة الحالية" name="boardTermStart" type="date" value={f.boardTermStart||''}/>
    <FormField label="تاريخ تأسيس الجمعية" name="foundedAt" type="date" value={f.foundedAt||''}/>
    {error&&<p className="form-error" role="alert">{error}</p>}{message&&<p className="save-message" role="status">{message}</p>}
    <Button type="submit" variant="primary">حفظ بيانات الجمعية</Button>
  </form></Fold>;
}
function AnswerBankCard({profile,reload}) {
  const [editing,setEditing]=useState(null),[copied,setCopied]=useState(''),[error,setError]=useState('');
  if(!profile)return null;
  const copy=async item=>{try{await navigator.clipboard.writeText(item.text);setCopied(item.key);setTimeout(()=>setCopied(''),1500);}catch{setError('تعذر النسخ؛ حدّد النص وانسخه يدويًا.');}};
  const save=async e=>{e.preventDefault();setError('');try{await api(`/api/profile/answers/${editing.key}`,{method:'PUT',body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget).entries()))});await reload();setEditing(null);}catch(err){setError(err.message);}};
  const tone=status=>status==='معتمد'?'green':status==='مسودة'?'amber':'muted';
  return <Fold id="answer-bank" title="بنك الإجابات الجاهزة" meta={`${profile.answers.filter(a=>a.status==='معتمد').length} من ${profile.answers.length} معتمدة`} description="نصوص معتمدة تُنسخ إلى بوابات الجهات وتُضاف إلى حزمة كل طلب. اكتبها مرة واحدة واعتمدها باسم المسؤول.">
    {error&&<Notice>{error}</Notice>}
    <ShowMore as="ul" className="answer-list" limit={5} items={profile.answers}>{item=><li key={item.key}><div><strong>{item.label}</strong> <Tag tone={tone(item.status)}>{item.status}{item.approvedBy?` · ${item.approvedBy}`:''}</Tag></div>{item.text&&<p style={{whiteSpace:'pre-line'}}>{item.text}</p>}<div className="action-group">{item.text&&<Button type="button" onClick={()=>copy(item)}>{copied===item.key?'نُسخ':'نسخ النص'}</Button>}<Button type="button" onClick={()=>setEditing(item)}>{item.text?'تعديل':'كتابة'}</Button></div></li>}</ShowMore>
    {editing&&<Modal title={editing.label} onClose={()=>setEditing(null)}><form className="form-grid" onSubmit={save}><FormField label="النص" name="text"><textarea name="text" rows="10" defaultValue={editing.text}/></FormField><FormField label="اعتمده (اسم المسؤول وصفته) — اتركه فارغًا ليبقى مسودة" name="approvedBy" value={editing.approvedBy||''}/>{error&&<p className="form-error" role="alert">{error}</p>}<Button type="submit" variant="primary">حفظ</Button></form></Modal>}
  </Fold>;
}
const KIT_TONE={ready:'green',expiring:'amber',updating:'amber',expired:'red',missing:'muted',outside:'muted'};
/** «حقيبة التقديم»: every document the funders' official sites ask for, most requested first, with Qalbi's register state. */
function DocumentKit({documents,onRegister}) {
  const [kit,setKit]=useState(null),[error,setError]=useState('');
  const stamp=documents.map(d=>`${d.id}:${d.updatedAt||''}:${d.status}`).join('|');
  useEffect(()=>{let active=true;api('/api/document-kit').then(v=>{if(active)setKit(v);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[stamp]);
  if(error)return <Notice tone="red">تعذر تحميل حقيبة التقديم: {error}</Notice>;
  if(!kit)return <Skeleton kind="rows"/>;
  if(!kit.kinds.length)return <p className="q-muted">لا توجد مستندات مطلوبة في دراسة المواقع الرسمية بعد.</p>;
  const s=kit.summary,label=Object.fromEntries(kit.kinds.map(k=>[k.id,k.label])),pct=Math.round(s.ready/s.kinds*100);
  const complete=kit.funders.filter(f=>f.complete),oneAway=kit.funders.filter(f=>f.missing.length===1&&!f.behindLogin);
  return <div className="doc-kit">
    <div className="doc-kit-head">
      <strong>{formatNumber(s.ready)} من {formatNumber(s.kinds)} مستندًا جاهزة</strong>
      <span>طلبتها المواقع الرسمية لـ{countLabel(s.funders,'جهة',true)}، منها {formatNumber(s.apply)} يمكن التقديم لها الآن</span>
      <div className="progress doc-kit-progress" role="img" aria-label={`${pct}% من المستندات جاهزة`}><span style={{width:`${pct}%`}}/></div>
    </div>
    <ShowMore as="ol" className="doc-kit-list" items={kit.kinds} limit={5}>{k=><li key={k.id} className={`doc-kit-row is-${k.register.state}`}>
      <div className="doc-kit-main">
        <b>{k.label}</b>
        <small>تطلبه {countLabel(k.count,'جهة')}{k.applyCount?` · ${formatNumber(k.applyCount)} يمكن التقديم لها الآن`:''}</small>
      </div>
      <Tag tone={KIT_TONE[k.register.state]}>{k.register.state==='outside'?'يُجهّز عند التقديم':k.register.label}</Tag>
      {k.category&&<Button type="button" onClick={()=>onRegister(k)}>{k.register.documentId?'تحديث':'تسجيل'}</Button>}
      <details className="q-disclosure doc-kit-more"><summary>الجهات ({formatNumber(k.count)})</summary>
        <ul className="doc-kit-funders">{k.funders.map(f=><li key={f.id}><a className="inline-link" href={`/organization.html?id=${f.id}`}>{f.name}</a>{f.standing==='apply'&&<Chip tone="teal">يمكن التقديم الآن</Chip>}</li>)}</ul>
        <p className="dir-prov">كما وردت في المواقع: {k.wording.join(' · ')}</p>
      </details>
    </li>}</ShowMore>
    <div className="doc-kit-outcome">
      <p><b>{formatNumber(complete.length)}</b> جهة مكتملة المستندات الآن{complete.length?`: ${complete.slice(0,6).map(f=>f.name).join('، ')}`:''}</p>
      {oneAway.length>0&&<details className="q-disclosure"><summary>{countLabel(oneAway.length,'جهة ينقصها')} مستند واحد</summary><ul className="doc-kit-funders">{oneAway.map(f=><li key={f.id}><a className="inline-link" href={`/organization.html?id=${f.id}`}>{f.name}</a><small>ينقص: {label[f.missing[0]]}</small></li>)}</ul></details>}
      {s.behindLogin>0&&<p className="q-muted">{countLabel(s.behindLogin,'جهة تعرض')} قائمة مستنداتها كاملة بعد التسجيل في بوابتها فقط.</p>}
      <p className="dir-prov">التصنيف آلي من نص الموقع الرسمي، والنص الأصلي تحت كل مستند. الجاهزية من سجل وثائق قلبي فقط.</p>
    </div>
  </div>;
}
function Requirements({data,workspace,reloadWorkspace,mutate}) {
  const [profile,reloadProfile]=useProfile();
  const [query,setQuery]=useState(''),[modal,setModal]=useState(null),[error,setError]=useState(''),[saving,setSaving]=useState(false),[message,setMessage]=useState('');
  const filtered=data.filter(d=>!(d.directoryKey&&!d['أبرز المتطلبات'])&&(!query||textSearch([d['الجهة'],d['أبرز المتطلبات'],d['التصنيف']],query))),documents=workspace.documents||[];
  const latestByType=Object.fromEntries(qalbiDocumentTypes.map(type=>[type,documents.filter(doc=>documentCategoryOf(doc)===type).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')))[0]]));
  const expired=doc=>doc?.expiresAt&&doc.expiresAt<today(),expiring=doc=>doc?.expiresAt&&doc.expiresAt>=today()&&doc.expiresAt<=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date(Date.now()+30*86400000));
  const readyCount=qalbiDocumentTypes.filter(type=>isCurrentReadyDocument(latestByType[type])).length,expiringCount=qalbiDocumentTypes.filter(type=>expiring(latestByType[type])&&!expired(latestByType[type])).length;
  const saveDocument=async e=>{e.preventDefault();setError('');setSaving(true);const body=Object.fromEntries(new FormData(e.currentTarget).entries()),id=body.id;delete body.id;try{await mutate(id?`/api/documents/${id}`:'/api/documents',id?'PUT':'POST',body);await reloadWorkspace();setMessage('تم حفظ بيانات الوثيقة.');setModal(null);}catch(e){setError(e.message);}finally{setSaving(false);}};
  const archive=[...documents].sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
  return <>
    <PageTitle title="الوثائق والمتطلبات" description="متطلبات الدعم وملف الوثائق الجاهزة لإعادة الاستخدام في الطلبات."/><DocumentAlerts/>
    <p className="q-muted">قد تتغير متطلبات الجهة. راجع مصدرها الرسمي قبل تجهيز الطلب.</p>
    <Fold open id="document-kit" title="حقيبة التقديم" description="كل مستند طلبته المواقع الرسمية للجهات، الأكثر طلبًا أولًا. جهّزه مرة وتقدّم به لكل الجهات.">
      <DocumentKit documents={documents} onRegister={k=>{setError('');const doc=documents.filter(d=>d.category===k.category).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')))[0];setModal(doc||{category:k.category,displayName:k.label,status:'غير متوفر'});}}/>
    </Fold>
    <QalbiProfileCard profile={profile} reload={reloadProfile}/>
    <AnswerBankCard profile={profile} reload={reloadProfile}/>
    <Fold id="qalbi-readiness" title="سجل الوثائق" meta={documents.length?countLabel(documents.length,'وثيقة'):'فارغ'} description="النسخ المحفوظة لكل وثيقة وسنواتها.">
      {expiringCount>0&&<Notice tone="amber">{countLabel(expiringCount,'وثيقة تنتهي')} خلال 30 يومًا.</Notice>}
      {message&&<p className="save-message" role="status">{message}</p>}
      <div className="document-archive-head">
        <div><small>كل سنة محفوظة كسجل مستقل؛ مرجع الموقع لا يعني أن النسخة اعتُمدت للتقديم.</small></div>
        <Button variant="secondary" onClick={()=>{setError('');setModal({category:'القوائم المالية المعتمدة',displayName:'',status:'قيد التحديث'});}}>إضافة وثيقة أو سنة</Button>
      </div>
      {archive.length?<ShowMore className="document-archive" limit={4} items={archive}>
        {doc=>{
          const state=documentReadinessState(doc);
          return <article className="document-archive-row" key={doc.id}>
            <div><strong>{doc.displayName}</strong><small>{documentCategoryOf(doc)}{doc.periodLabel?` · ${doc.periodLabel}`:''}{doc.issuedDate?` · صدر ${formatDate(doc.issuedDate)}`:''}</small></div>
            <Tag tone={documentReadinessTone(state)}>{state}</Tag>
            <div className="document-archive-actions">
              <DocumentFileControl doc={doc} onUploaded={reloadWorkspace}/>
              {doc.url&&<a className="inline-link" href={doc.url} target="_blank" rel="noopener noreferrer">فتح المرجع <Icon name="external" size={13}/></a>}
              <Button onClick={()=>{setError('');setModal(doc);}}>تعديل</Button>
            </div>
          </article>;
        }}
      </ShowMore>:<Empty title="لا توجد وثائق مسجلة بعد">أضف أول وثيقة، ثم ارفع ملفها لتُستخدم في كل طلب.</Empty>}
    </Fold>
    <Fold id="funder-requirements" title="متطلبات كل جهة" meta={countLabel(filtered.length,'جهة')}><div className="filter-panel"><SearchBox value={query} onChange={setQuery} placeholder="ابحث باسم الجهة أو المتطلب"/><span className="filter-count">{countLabel(filtered.length,'جهة')}</span></div>
    <ShowMore className="requirements-list" limit={6} items={filtered}>{d=><details className="requirement-card" key={d.id}>
      <summary><span><strong>{d['الجهة']}</strong><small>{d['التصنيف']}</small></span></summary>
      <ul>{String(d['أبرز المتطلبات']||'غير محددة في الملف').split(/[؛;]/).filter(Boolean).map((r,i)=><li key={i}>{r.trim()}</li>)}</ul>
      <a className="inline-link" href={`/organization.html?id=${d.id}`}>ملف الجهة الكامل <Icon name="arrow" size={14}/></a>
    </details>}</ShowMore></Fold>
    {modal&&<Modal title={modal.id?'تحديث وثيقة جاهزية':'إضافة وثيقة إلى السجل'} onClose={()=>setModal(null)}>
      <form className="form-grid" onSubmit={saveDocument}>
        <input type="hidden" name="id" value={modal.id||''}/><input type="hidden" name="baseUpdatedAt" value={modal.updatedAt||''}/>
        {modal.id?<input type="hidden" name="category" value={modal.category}/>:<FormField label="نوع الوثيقة" name="category"><select name="category" required defaultValue={modal.category||''} onChange={e=>setModal({...modal,category:e.target.value})}><option value="" disabled>اختر نوع الوثيقة</option>{qalbiDocumentCategories.map(category=><option key={category}>{category}</option>)}</select></FormField>}
        <FormField label="اسم النسخة" name="displayName" value={modal.displayName||''} required/>
        <FormField label="الفترة أو السنة" name="periodLabel" value={modal.periodLabel||''} placeholder="مثال: 2025 أو 2024–2025"/>
        <FormField label="رابط الملف أو المصدر الرسمي" name="url" type="url" value={modal.url||''} placeholder="https://…"/>
        <FormField label="الحالة" name="status" value={modal.status||'قيد التحديث'}><select name="status" defaultValue={modal.status||'قيد التحديث'}><option>قيد التحديث</option><option>جاهز</option><option>غير متوفر</option></select></FormField>
        <FormField label="تاريخ الإصدار" name="issuedDate" type="date" value={modal.issuedDate||''}/>
        <FormField label="تاريخ الانتهاء" name="expiresAt" type="date" value={modal.expiresAt||''}/>
        {documentCategoryOf(modal)==='تصريح التبرعات الإلكتروني'&&<FormField label="حالة تقارير تصريح qalbi.sa بعد مراجعة السجل الرسمي" name="donationReportsStatus"><select name="donationReportsStatus" defaultValue={modal.donationReportsStatus||'غير متحقق'}><option>غير متحقق</option><option>متأخرة</option><option>محدثة</option></select></FormField>}
        <FormField label="ملاحظات للفريق" name="notes" value={modal.notes||''}><textarea name="notes" rows="3" defaultValue={modal.notes||''}/></FormField>
        {error&&<p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions"><Button type="button" onClick={()=>setModal(null)}>إلغاء</Button><Button type="submit" variant="primary" disabled={saving}>{saving?'يحفظ…':'حفظ الوثيقة'}</Button></div>
      </form>
    </Modal>}
  </>;
}

function ImpactCard() {
  const [profile,reload]=useProfile(),[open,setOpen]=useState(false),[error,setError]=useState('');
  if(!profile)return null;
  const add=async e=>{e.preventDefault();setError('');try{await api('/api/profile/impact',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget).entries()))});await reload();setOpen(false);}catch(err){setError(err.message);}};
  const remove=async id=>{if(!confirm('حذف هذا المؤشر؟'))return;try{await api(`/api/profile/impact/${id}`,{method:'DELETE'});await reload();}catch(e){alert(e.message);}};
  return <Card id="impact" title="ملف الإنجاز والأثر" description="أرقام موثقة بمصدرها وتاريخها، تُضاف إلى حزمة كل طلب. لا يُستخدم رقم بلا مصدر." action={<Button variant="secondary" onClick={()=>{setError('');setOpen(true);}}><Icon name="plus" size={17}/> إضافة مؤشر</Button>}>
    {profile.impact.length?<dl className="summary-list">{profile.impact.map(item=><div key={item.id}><dt>{item.label}{item.period?` · ${item.period}`:''}<br/><small>{item.source} · {formatDate(item.checkedAt)}</small></dt><dd>{Number(item.value).toLocaleString('en-US',{numberingSystem:'latn'})} {item.unit} <RowMenu><Button type="button" variant="danger" onClick={()=>remove(item.id)}>حذف</Button></RowMenu></dd></div>)}</dl>:<Empty title="لا توجد مؤشرات موثقة بعد">مثل عدد العمليات والقسطرات والمستفيدين والمبالغ المصروفة.</Empty>}
    {open&&<Modal title="مؤشر أثر موثق" onClose={()=>setOpen(false)}><form className="form-grid" onSubmit={add}><FormField label="المؤشر" name="label" placeholder="مثال: عمليات قسطرة منفذة" required/><FormField label="القيمة" name="value" type="number" step="any" required/><FormField label="الوحدة" name="unit" placeholder="حالة، مستفيد، ريال"/><FormField label="الفترة" name="period" placeholder="مثال: 2026"/><FormField label="المصدر" name="source" placeholder="سجل الجمعية، تقرير سنوي، رابط" required/><FormField label="تاريخ التحقق" name="checkedAt" type="date" required/>{error&&<p className="form-error" role="alert">{error}</p>}<Button type="submit" variant="primary">حفظ</Button></form></Modal>}
  </Card>;
}
function OutcomesCard() {
  const [summary,setSummary]=useState(null),[error,setError]=useState('');
  useEffect(()=>{api('/api/outcomes').then(setSummary).catch(err=>setError(err.message));},[]);
  const sar=value=>value?`${Number(value).toLocaleString('en-US',{numberingSystem:'latn'})} ريال`:'—';
  const rate=value=>value===null||value===undefined?'لا قرارات بعد':`${value}%`;
  return <Card id="outcomes" title="نتائج الطلبات" description="المطلوب والمعتمد والمستلم ونسبة القبول لكل جهة، مما سجّله الفريق في صفحة الطلبات فقط.">
    {error&&<Notice>{error}</Notice>}
    {summary&&(summary.funders.length?<><dl className="summary-list q-summary-rows"><div><dt>طلبات أُرسلت أو حُسمت</dt><dd>{summary.total.submitted}</dd></div><div><dt>نسبة القبول من المحسوم</dt><dd>{rate(summary.total.successRate)}</dd></div><div><dt>المطلوب</dt><dd>{sar(summary.total.requested)}</dd></div><div><dt>المعتمد</dt><dd>{sar(summary.total.approved)}</dd></div><div><dt>المستلم فعليًا</dt><dd>{sar(summary.total.received)}</dd></div></dl>
      <ul className="clean-list">{summary.funders.map(row=><li key={row.funder}><strong>{row.funder}</strong> <small>{[countLabel(row.submitted,'طلب'),row.accepted||row.rejected?`مقبول ${row.accepted} · معتذر ${row.rejected} · القبول ${rate(row.successRate)}`:'لا قرار بعد',row.requested&&`مطلوب ${sar(row.requested)}`,row.approved&&`معتمد ${sar(row.approved)}`,row.received&&`مستلم ${sar(row.received)}`].filter(Boolean).join(' · ')}</small>{row.lessons.map((item,index)=><small key={index} style={{display:'block'}}>{item.date?`${formatDate(item.date)}: `:''}{item.reason&&`السبب: ${item.reason}`}{item.reason&&item.lesson?' · ':''}{item.lesson&&`الدرس: ${item.lesson}`}</small>)}</li>)}</ul></>:<Empty title="لا توجد طلبات مرسلة بعد">سجّل المرحلة والمبالغ في صفحة الطلبات بعد الإرسال والقرار.</Empty>)}
    <a className="inline-link" href="/applications.html">تحديث الطلبات <Icon name="arrow" size={15}/></a>
  </Card>;
}
function Reports({data,workspace}) {
  const [opportunities,setOpportunities]=useState([]);useEffect(()=>{api('/api/opportunities').then(setOpportunities).catch(()=>{});},[]);
  const [backups,setBackups]=useState([]),[backupBusy,setBackupBusy]=useState(false),[restoringBackup,setRestoringBackup]=useState(''),[backupMessage,setBackupMessage]=useState('');
  const loadBackups=()=>api('/api/backups').then(setBackups).catch(e=>setBackupMessage(e.message));
  useEffect(()=>{loadBackups();},[]);
  const createBackup=async()=>{setBackupBusy(true);setBackupMessage('');try{await api('/api/backups',{method:'POST'});await loadBackups();setBackupMessage('تم إنشاء النسخة الاحتياطية.');}catch(e){setBackupMessage(e.message);}finally{setBackupBusy(false);}};
  const restoreBackup=async item=>{if(!confirm(`استعادة نسخة ${formatDate(item.createdAt)}؟ ستستبدل بيانات الفرص والجهات والمهام والوثائق بحالتها وقت النسخة. سينشئ النظام نسخة أمان للحالة الحالية قبل الاستعادة.`))return;setRestoringBackup(item.name);setBackupMessage('');try{const result=await api(`/api/backups/${encodeURIComponent(item.name)}`,{method:'POST',body:JSON.stringify({confirm:true})});setBackupMessage(`تمت الاستعادة. نسخة الأمان الحالية: ${result.safetyBackup}`);location.reload();}catch(e){setBackupMessage(e.message);setRestoringBackup('');}};
  const apps=workspace.applications||{},tasks=workspace.tasks||[],needs=workspace.needs||[],partners=workspace.partners||[],manualOpportunities=workspace.manualOpportunities||[],financialNeeds=needs.filter(need=>!isQalbiStoreProject(need)),withRequired=financialNeeds.filter(hasRequiredAmountEvidence),withAvailable=financialNeeds.filter(hasAvailableAmountEvidence),withCompleteFunding=financialNeeds.filter(need=>hasRequiredAmountEvidence(need)&&hasAvailableAmountEvidence(need)),requiredTotal=withRequired.reduce((sum,need)=>sum+Number(need.requiredAmount),0),availableTotal=withAvailable.reduce((sum,need)=>sum+Number(need.availableAmount),0),confirmedGap=withCompleteFunding.reduce((sum,need)=>sum+Math.max(0,Number(need.requiredAmount)-Number(need.availableAmount)),0);
  const submitted=Object.values(apps).filter(a=>['تم التقديم','قيد المراجعة','مقبول','مرفوض'].includes(a.status)).length,preparing=Object.values(apps).filter(a=>a.status==='قيد التجهيز').length;
  const overdue=tasks.filter(t=>t.status!=='مكتملة'&&t.dueDate&&t.dueDate<today()).length;
  const exportCsv=()=>{const rows=[['النوع','الاسم','الحالة','التاريخ / الاستحقاق','المبلغ المطلوب','المبلغ المتوفر','المسؤول أو التواصل','الرقم المرجعي / الملاحظات','الرابط'],...data.map(d=>{const a=apps[String(d.id)]||{};return ['جهة دعم',d['الجهة'],a.status||d['حالة التقديم'],a.date||d['الموعد النهائي'],'','',a.owner||d['المسؤول'],a.reference,d['رابط التقديم']]}),...opportunities.map(o=>{const a=workspace.opportunityApplications?.[o.id]||{};return ['فرصة رصد آلي',o.title,a.status||'يحتاج تحقق',a.date||o.deadline,'','','',a.reference||o.sourceName,a.applicationUrl||o.opportunityUrl]}),...manualOpportunities.map(o=>['فرصة واردة',o.title,o.status,o.deadline,o.amount,'',o.owner,[o.nextAction,o.requirements,o.notes].filter(Boolean).join(' | '),o.applicationUrl||o.opportunityUrl||o.sourceUrl]),...tasks.map(t=>['مهمة',t.title,t.status,t.dueDate,'','',t.owner,t.notes,t.relatedId]),...needs.map(n=>['احتياج',n.name,n.category,'',hasRequiredAmountEvidence(n)?n.requiredAmount:'',hasAvailableAmountEvidence(n)?n.availableAmount:'','',[n.requiredAmount!==null&&n.requiredAmount!==undefined&&!hasRequiredAmountEvidence(n)?`مبلغ مطلوب مدخل غير موثق: ${n.requiredAmount}`:'',n.availableAmount!==null&&n.availableAmount!==undefined&&!hasAvailableAmountEvidence(n)?`مبلغ متوفر مدخل غير موثق: ${n.availableAmount}`:'',n.projectSummary,n.targetBeneficiaries,n.expectedImpact,n.duration,n.budgetBreakdown,n.costSource,n.costSourceCheckedAt,n.availableAmountSource,n.availableAmountCheckedAt,n.historicalBudgetYear&&n.historicalBudgetReference?`مرجع ميزانية تاريخي ${n.historicalBudgetYear} (لا يمثل طلبًا حاليًا): ${n.historicalBudgetReference}`:'',n.historicalBudgetSource,n.serviceProvider,n.serviceCapacity,n.projectOwner,n.notes].filter(Boolean).join(' | '),n.sourceUrl]),...partners.map(p=>['شريك',p.name,p.status,p.nextFollowup,'','',p.contactName,p.notes,p.channel])];const cell=v=>{const value=String(v??'');return `"${(/^[=+\-@\t\r]/.test(value)?`'${value}`:value).replace(/"/g,'""')}"`;};const csv='\ufeff'+rows.map(row=>row.map(cell).join(',')).join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download='qalbi-funding-report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);};
  return <><PageTitle title="التقارير" description="ملخص بيانات الجهات والطلبات والمهام والاحتياجات." action={<div className="action-group"><Button variant="primary" onClick={exportCsv}>تصدير CSV</Button><a className="button secondary" href="/api/backup">نسخة JSON</a></div>}/><ReportMonthLine/><details className="q-howto"><summary><b>عن التقرير</b><span>يعرض ما سجّله الفريق فقط</span></summary><ul><li>التقرير يعرض ما سجّله الفريق.</li><li>بيانات الأثر تتطلب إدخال نتائج ومؤشرات ومبالغ فعلية موثقة.</li></ul></details><section className="q-figures four" aria-label="ملخص التقرير"><FigureTile value={data.length} label="جهات الدعم"/><FigureTile value={submitted} label="مرسلة أو محسومة" title="طلبات مرسلة أو محسومة"/><FigureTile value={preparing} label="قيد التجهيز" title="طلبات قيد التجهيز"/><FigureTile value={overdue} label="مهام متأخرة"/></section><div className="dashboard-grid"><Card title="ملخص المتابعة"><dl className="summary-list q-summary-rows"><div><dt>فرص رصد آلي</dt><dd>{opportunities.length}</dd></div><div><dt>فرص واردة سجلها الفريق</dt><dd>{manualOpportunities.length}</dd></div><div><dt>سجلات الشركاء والمتبرعون</dt><dd>{partners.length}</dd></div><div><dt>المهام</dt><dd>{tasks.length}</dd></div><div><dt>مشاريع المتجر المرجعية</dt><dd>{needs.length-financialNeeds.length}</dd></div><div><dt>احتياجات مالية</dt><dd>{financialNeeds.length}</dd></div><div><dt>المطلوب المسجل</dt><dd>{withRequired.length?`${requiredTotal.toLocaleString('en-US', {numberingSystem:'latn'})} ريال`:'غير مسجل'}</dd></div><div><dt>المتوفر الموثق</dt><dd>{withAvailable.length?`${availableTotal.toLocaleString('en-US', {numberingSystem:'latn'})} ريال`:'غير مسجل'}</dd></div><div><dt>الفجوة المحسوبة</dt><dd>{withCompleteFunding.length?`${confirmedGap.toLocaleString('en-US', {numberingSystem:'latn'})} ريال`:'غير محسوبة'}</dd></div></dl></Card><OutcomesCard/><ImpactCard/><Card title="جاهزية تقرير الأثر" description="تحتاج تقارير الأثر إلى بيانات موثقة."><ul className="clean-list"><li>مؤشرات المشروع والنتائج المستهدفة والمحققة</li><li>عدد المستفيدين ببيانات غير معرّفة شخصيًا</li><li>المبالغ المستلمة والمصروفة وإثباتاتها</li><li>قصة أثر معتمدة من الجمعية</li></ul><a className="inline-link" href="/needs.html">تحديث الاحتياجات <Icon name="arrow" size={15}/></a></Card></div><Card title="النسخ الاحتياطية" description="يحفظ النظام نسخة يومية لكل يوم خلال آخر 30 يومًا، مع أحدث 20 لقطة إضافية على مساحة Railway؛ نزّل نسخة JSON واحفظها خارج المنصة للحماية من فقدان مساحة التخزين." action={<Button variant="secondary" onClick={createBackup} disabled={backupBusy||Boolean(restoringBackup)}>{backupBusy?'جارٍ الإنشاء…':'إنشاء نسخة الآن'}</Button>}>{backupMessage&&<p className="save-message" role="status">{backupMessage}</p>}{backups.length?<div className="backup-list">{backups.map(item=><div className="backup-row" key={item.name}><span><strong>{formatDate(item.createdAt)}</strong><small>{(item.bytes/1024).toFixed(1)} كيلوبايت</small></span><div className="action-group"><a className="inline-link" href={`/api/backups/${encodeURIComponent(item.name)}`}>تنزيل النسخة <Icon name="external" size={14}/></a><Button variant="danger" onClick={()=>restoreBackup(item)} disabled={backupBusy||Boolean(restoringBackup)}>{restoringBackup===item.name?'جارٍ الاستعادة…':'استعادة'}</Button></div></div>)}</div>:<Empty>لا توجد نسخ محفوظة حتى الآن؛ ينشئ النظام أول نسخة تلقائيًا بعد بدء التشغيل.</Empty>}</Card></>;
}

const registrationStatuses=['غير معروف','غير مسجلين','قيد القبول','شريك معتمد'];
function EligibilityCard({donorId,refreshKey}) {
  const [result,setResult]=useState(null),[error,setError]=useState('');
  useEffect(()=>{let live=true;api(`/api/eligibility/donor/${donorId}`).then(value=>{if(live)setResult(value);}).catch(err=>{if(live)setError(err.message);});return()=>{live=false;};},[donorId,refreshKey]);
  if(error)return <Card title="أهلية قلبي لهذه الجهة"><Notice>{error}</Notice></Card>;
  if(!result||!result.checks.length)return null;
  const tone=status=>status==='جاهز'?'green':status==='ينقص'?'amber':'muted';
  return <Card title="أهلية قلبي لهذه الجهة" description={result.note} action={<Tag tone={result.ready?'green':'amber'}>{result.ready?'جاهز للتقديم':`ينقص ${result.missing}`}</Tag>}><ul className="clean-list check-list">{result.checks.map(item=><li key={item.code}><Tag tone={tone(item.status)}>{item.status}</Tag><span>{item.label}{item.status!=='غير مسجل'&&item.detail?<> · <small>{item.detail}</small></>:null}</span></li>)}</ul>{result.checks.some(item=>item.status==='غير مسجل')&&<p className="q-count-line">«غير مسجل»: سجّل المعلومة في ملف جاهزية قلبي.</p>}<a className="inline-link" href="/requirements.html#qalbi-profile">تحديث بيانات الجمعية <Icon name="arrow" size={14}/></a></Card>;
}
function OrganizationDetail({data,workspace,mutate,reloadWorkspace,reloadDonors}) {
  const id=new URLSearchParams(location.search).get('id'),d=data.find(x=>String(x.id)===String(id));
  const [editOpen,setEditOpen]=useState(false),[editError,setEditError]=useState(''),[appMessage,setAppMessage]=useState(null),[standingInfo,setStandingInfo]=useState(null);
  useEffect(()=>{if(!id||!d)return;let active=true;api(`/api/standing?id=${encodeURIComponent(id)}`).then(value=>{if(active)setStandingInfo(value.standing||null);}).catch(()=>{});return()=>{active=false;};},[id,Boolean(d),d?.updatedAt]);
  if(!d)return <><PageTitle title="الجهة غير موجودة"/><Empty action={<LinkButton href="/organizations.html" variant="primary">العودة إلى الجهات</LinkButton>}/></>;
  const rec=workspace.applications?.[String(id)]||{status:d['حالة التقديم']||'غير موثق في ملف المتابعة',owner:'',date:'',reference:''};
  const routeKind=donorRouteKind(d),windowFieldLabel=routeKind==='grant'?'نافذة التقديم':routeKind==='partnership'?'استقبال مقترحات الشراكة':routeKind==='incubator'?'دورة التسجيل والقبول':'توافر التمويل المسترد',windowFieldValue=routeKind==='partnership'?(d['دورة التقديم']||donorRouteNote(d)):`${windowStatusLabel(donorWindowStatus(d))} · ${d['دورة التقديم']||donorRouteNote(d)}`;
  const saveApplication=async e=>{e.preventDefault();setAppMessage(null);try{await mutate(`/api/applications/${id}`,'PUT',Object.fromEntries(new FormData(e.currentTarget).entries()));await reloadWorkspace();setAppMessage({tone:'green',text:'حُفظت حالة الطلب.'});}catch(error){setAppMessage({tone:'red',text:error.message});}};
  const started=['قيد التجهيز','تم التقديم','قيد المراجعة','مقبول'].includes(rec.status);
  // The server asks for the case or project first, so the button prepares the status card instead of saving blind.
  const startApplication=()=>{const card=document.getElementById('application-status'),status=card?.querySelector('select[name="status"]'),need=card?.querySelector('[name="needId"]');if(status)status.value='قيد التجهيز';setAppMessage({tone:'green',text:'اختر الحالة أو المشروع الذي يخدمه الطلب، ثم اضغط «حفظ حالة الطلب».'});card?.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>(need||status)?.focus(),400);};
  const saveDonor=async e=>{e.preventDefault();setEditError('');const body=Object.fromEntries(new FormData(e.currentTarget).entries());try{await mutate(`/api/donors/${id}`,'PUT',body);await reloadDonors();setEditOpen(false);}catch(error){setEditError(error.message);}};
  const windows=['نعم','موسمي','لا','غير محدد'];
  return <><PageTitle title={d['الجهة']} description={`${d['المدينة']} · أولوية ${d['الأولوية']}`} action={<div className="action-group">{started?<LinkButton href="/applications.html" variant="primary">الطلب في المسار</LinkButton>:<Button variant="primary" onClick={startApplication}>ابدأ طلبًا</Button>}<Button onClick={()=>{setEditError('');setEditOpen(true);}}>تحديث بيانات الجهة</Button><LinkButton href="/organizations.html">كل الجهات</LinkButton></div>}/>{standingInfo&&<p className={`standing-line standing-${standingInfo.key}`}><b>{standingInfo.label}</b><span>{standingInfo.reason} · {standingInfo.source}{standingInfo.checkedAt?` ${formatDate(standingInfo.checkedAt)}`:''} · {standingInfo.next}</span></p>}<Notice tone={hasFreshDonorVerification(d)?'green':'muted'}>مصدر الملف: {d['المصدر/التحقق']||'غير مسجل'}{d['آخر تحقق بواسطة الجمعية']?` · آخر تحقق للفريق: ${d['آخر تحقق بواسطة الجمعية']} في ${formatDate(d['آخر تحقق'])}.`:''}{d['آخر مراجعة مصدر']&&<> · {d['مراجعة المصدر بواسطة']||'مراجعة المصدر'} في {formatDate(d['آخر مراجعة مصدر'])}</>}</Notice>{d['ملاحظة التحقق']&&<Notice tone={hasFreshDonorVerification(d)?'green':'amber'}>ملاحظة المصدر: {d['ملاحظة التحقق']}{d['رابط مصدر التحقق']&&<> · <a href={d['رابط مصدر التحقق']} target="_blank" rel="noopener noreferrer">فتح المصدر <Icon name="external" size={13}/></a></>}</Notice>}
    {/* The file opens on the one thing to do (the application), then how to apply; the funder's facts are folded. */}
    <div className="org-flow">
    <Card id="application-status" title="حالة الطلب" description="تظهر الحالة المحفوظة لكل فريق الجمعية."><form className="application-fields detail-form" data-before={PRE_SUBMIT.has(rec.status||'')?'1':undefined} onChange={e=>{if(e.target.name==='status')e.currentTarget.dataset.before=PRE_SUBMIT.has(e.target.value)?'1':'';}} onSubmit={saveApplication}><input type="hidden" name="id" value={id}/><label>حالة الطلب<select name="status" defaultValue={rec.status}>{applicationStatuses.map(x=><option key={x} value={x}>{stageText(x)}</option>)}</select></label><label>الحالة أو المشروع الذي يخدمه الطلب<select name="needId" defaultValue={rec.needId||''}><option value="">لم يُربط بعد</option>{(workspace.needs||[]).map(n=><option key={n.id} value={n.id}>{n.qalbi?.code?`${n.qalbi.code} · `:''}{n.name}</option>)}</select></label><label>مسؤول الطلب<input name="owner" defaultValue={rec.owner||''} placeholder="اسم المسؤول"/></label><label className="after-submit">تاريخ التقديم<input name="date" type="date" defaultValue={rec.date||''}/></label><label className="after-submit">رقم الطلب من منصة الجهة<input name="reference" defaultValue={rec.reference||''} placeholder="من رسالة التأكيد أو صفحة الطلب"/></label><Button type="submit" variant="primary">حفظ حالة الطلب</Button>{appMessage&&<p className={appMessage.tone==='red'?'form-error':'save-message'} role={appMessage.tone==='red'?'alert':'status'}>{appMessage.text}</p>}</form>{(rec.rejectionReason||rec.lessonLearned||hasAmount(rec.approvedAmount))&&<Notice>{hasAmount(rec.approvedAmount)&&`المعتمد: ${Number(rec.approvedAmount).toLocaleString('en-US',{numberingSystem:'latn'})} ريال${hasAmount(rec.receivedAmount)?` · المستلم: ${Number(rec.receivedAmount).toLocaleString('en-US',{numberingSystem:'latn'})} ريال`:''}. `}{rec.rejectionReason&&`سبب الاعتذار السابق${rec.decisionDate?` (${formatDate(rec.decisionDate)})`:''}: ${rec.rejectionReason}. `}{rec.lessonLearned&&`الدرس المستفاد: ${rec.lessonLearned}`}</Notice>}<small>المبالغ ونتيجة القرار وسبب الاعتذار تُسجّل من <a href="/applications.html">صفحة الطلبات</a>.</small></Card>
    {donorRouteKind(d)==='grant'?<ApplicationGuide title={d['الجهة']} windowStatus={donorWindowStatus(d)} deadline={d['الموعد النهائي']} method={d['قناة التقديم']} applicationUrl={d['رابط التقديم']} registrationUrl={d['رابط التسجيل']} sourceUrl={d['رابط مصدر التحقق']||d['رابط الموقع الرسمي']} requirements={d['أبرز المتطلبات']} documents={workspace.documents||[]} trackingHref={'/organization.html?id='+id} windowNote={d['آخر تحقق بواسطة الجمعية']?'تحقق '+d['آخر تحقق بواسطة الجمعية']+' · '+formatDate(d['آخر تحقق']):standingInfo?`${standingInfo.source}${standingInfo.checkedAt?` ${formatDate(standingInfo.checkedAt)}`:''}`:''}/>:<Notice tone="amber">{donorRouteNote(d)} راجع طبيعة المسار ومتطلباته قبل تسجيله كطلب منحة.</Notice>}
    {donorRouteKind(d)==='grant'&&<PackageHelper kind="donor" id={id}/>}
    <details className="q-disclosure org-info"><summary>معلومات الجهة: الروابط والأهلية والمتطلبات والتفاصيل</summary><div className="org-info-body">
    <Card title="روابط الجهة" description="آلية التقديم والرابط المسجل. تحقق من أن الرابط يفتح بوابة طلب فعلية قبل الإرسال."><div className="detail-link">{d['رابط التقديم']?<a className="button" href={d['رابط التقديم']} target="_blank" rel="noopener noreferrer">فتح الرابط المسجل <Icon name="external" size={16}/></a>:<Tag tone="amber">رابط تقديم مباشر غير مسجل</Tag>}{d['رابط الموقع الرسمي']&&<a className="inline-link" href={d['رابط الموقع الرسمي']} target="_blank" rel="noopener noreferrer">الموقع الرسمي <Icon name="external" size={14}/></a>}</div></Card>
    <EligibilityCard donorId={id} refreshKey={JSON.stringify([d['حالة التسجيل لدى الجهة'],d.updatedAt])}/>
    <Card title="متطلبات الجهة" description="تحقق من الشروط مع الجهة قبل بدء الطلب." action={<Tag tone={hasFreshDonorVerification(d)?'green':'muted'}>{d['آخر تحقق بواسطة الجمعية']?`تحقق الفريق · ${formatDate(d['آخر تحقق'])}`:d['آخر مراجعة مصدر']?`مراجعة المصدر الرسمي · ${formatDate(d['آخر مراجعة مصدر'])}`:'من ملف المتابعة'}</Tag>}><ul className="clean-list">{String(d['أبرز المتطلبات']||'غير محددة في الملف').split(/[؛;]/).filter(Boolean).map((x,i)=><li key={i}>{x.trim()}</li>)}</ul></Card>
    <Card title="تفاصيل الدعم"><ShowMore className="detail-grid q-detail-rows" limit={5} items={[['التصنيف',d['التصنيف']],['طبيعة المسار',d['طبيعة المسار']||donorRouteLabel(d)],['نوع الدعم',d['نوع الدعم']],['مجالات الدعم',d['مجالات الدعم']],['ملاءمة قلبي',d['ملاءمة قلبي']],['آلية التقديم',d['قناة التقديم']],[windowFieldLabel,windowFieldValue],['النمط السابق (ليس موعدًا معلنًا)',d['النمط السابق']],['الموعد النهائي',d['الموعد النهائي']],['النطاق الجغرافي',d['النطاق الجغرافي']],['حالة التسجيل لدى الجهة',`${d['حالة التسجيل لدى الجهة']||'غير معروف'}${d['صاحب الحساب في البوابة']?` · الحساب باسم ${d['صاحب الحساب في البوابة']}`:''}`],['المتابعة القادمة',formatDate(d['المتابعة القادمة'])],['المسؤول',d['المسؤول']],['الخطوة التالية',d['الخطوة التالية']]].filter(([,v])=>String(v||'').trim()&&!/^(غير محدد|غير معلن|غير معروف)$/.test(String(v).trim()))}>{([l,v])=><div key={l}><small>{l}</small><strong>{v}</strong></div>}</ShowMore></Card>
    </div></details>
    </div>
    {editOpen&&<Modal title="تحديث بيانات الجهة من المصدر الرسمي" onClose={()=>setEditOpen(false)}><form className="form-grid form-wide" onSubmit={saveDonor}><FormField label="أولوية المتابعة" name="الأولوية" value={d['الأولوية']||'ج'}><select name="الأولوية" defaultValue={d['الأولوية']||'ج'}><option value="أ">أ · عالية</option><option value="ب">ب · متوسطة</option><option value="ج">ج · متابعة دورية</option></select></FormField><FormField label="ملاءمة قلبي ولماذا" name="ملاءمة قلبي" value={d['ملاءمة قلبي']||''}><textarea name="ملاءمة قلبي" rows="3" defaultValue={d['ملاءمة قلبي']||''}/></FormField><FormField label="حالة نافذة التقديم" name="نافذة مفتوحة الآن؟" value={d['نافذة مفتوحة الآن؟']||'غير محدد'}><select name="نافذة مفتوحة الآن؟" defaultValue={d['نافذة مفتوحة الآن؟']||'غير محدد'}>{windows.map(x=><option key={x}>{x}</option>)}</select></FormField><FormField label="الموعد النهائي أو وصفه" name="الموعد النهائي" value={d['الموعد النهائي']||''} placeholder="تاريخ محدد أو حسب الإعلان"/><FormField label="دورة التقديم" name="دورة التقديم" value={d['دورة التقديم']||''}/><FormField label="النمط السابق (ليس موعدًا معلنًا)" name="النمط السابق" value={d['النمط السابق']||''} placeholder="مثال: تفتح عادة يوليو–أغسطس"/><FormField label="حالة التسجيل لدى الجهة" name="حالة التسجيل لدى الجهة" value={d['حالة التسجيل لدى الجهة']||'غير معروف'}><select name="حالة التسجيل لدى الجهة" defaultValue={d['حالة التسجيل لدى الجهة']||'غير معروف'}>{registrationStatuses.map(x=><option key={x}>{x}</option>)}</select></FormField><FormField label="صاحب الحساب في بوابة الجهة" name="صاحب الحساب في البوابة" value={d['صاحب الحساب في البوابة']||''} placeholder="اسم الموظف — لا تُحفظ كلمات المرور"/><FormField label="النطاق الجغرافي" name="النطاق الجغرافي" value={d['النطاق الجغرافي']||''} placeholder="وطني، أو منطقة محددة"/><FormField label="رابط التقديم" name="رابط التقديم" type="text" value={d['رابط التقديم']||''} placeholder="https://… أو mailto:البريد الرسمي"/><FormField label="رابط تسجيل الجهة" name="رابط التسجيل" type="url" value={d['رابط التسجيل']||''} placeholder="إن كان مطلوبًا قبل تقديم المنحة"/><FormField label="رابط الموقع الرسمي" name="رابط الموقع الرسمي" type="url" value={d['رابط الموقع الرسمي']||''} placeholder="https://…"/><FormField label="رابط صفحة الرصد الآلي" name="رابط مصدر الرصد" type="url" value={d['رابط مصدر الرصد']||''} placeholder="اتركه فارغًا لاستخدام الموقع الرسمي"/><FormField label="طريقة متابعة المصدر" name="طريقة الرصد" value={d['طريقة الرصد']||'آلي'}><select name="طريقة الرصد" defaultValue={d['طريقة الرصد']||'آلي'}><option>آلي</option><option>يدوي</option></select></FormField><FormField label="سبب المراجعة اليدوية" name="ملاحظة الرصد" value={d['ملاحظة الرصد']||''}/><FormField label="رابط صفحة التحقق المباشرة" name="رابط مصدر التحقق" type="url" value={d['رابط مصدر التحقق']||d['رابط الموقع الرسمي']||''} placeholder="https://…"/><FormField label="دليل أهلية قلبي / متطلبات الدعم" name="أبرز المتطلبات" value={d['أبرز المتطلبات']||''}><textarea name="أبرز المتطلبات" rows="4" defaultValue={d['أبرز المتطلبات']||''}/></FormField><FormField label="مجالات الدعم" name="مجالات الدعم" value={d['مجالات الدعم']||''}/><FormField label="نوع الدعم" name="نوع الدعم" value={d['نوع الدعم']||''}/><FormField label="طبيعة المسار" name="طبيعة المسار" value={d['طبيعة المسار']||donorRouteOptions[0]}><select name="طبيعة المسار" defaultValue={d['طبيعة المسار']||donorRouteOptions[0]}>{donorRouteOptions.map(option=><option key={option}>{option}</option>)}</select></FormField><FormField label="قناة التقديم" name="قناة التقديم" value={d['قناة التقديم']||''}/><FormField label="موعد المتابعة القادم" name="المتابعة القادمة" type="date" value={d['المتابعة القادمة']||''}/><FormField label="المسؤول عن المتابعة" name="المسؤول" value={d['المسؤول']||''}/><FormField label="الخطوة التالية" name="الخطوة التالية" value={d['الخطوة التالية']||''}/><FormField label="المصدر أو رقم الإعلان" name="المصدر/التحقق" value={d['المصدر/التحقق']||''} required/><FormField label="اسم الموظف الذي تحقّق من الفريق اليوم" name="تم التحقق بواسطة" value="" placeholder="أدخله فقط إذا تحققت الآن من المصدر الرسمي"/><p className="form-hint">من دون اسم موظف، تُحفظ مراجعة المصدر بتاريخها ولا تُوسم الجهة على أنها تحققت من الفريق.</p><FormField label="ملاحظة التحقق أو المصدر" name="ملاحظة التحقق" value={d['ملاحظة التحقق']||''}><textarea name="ملاحظة التحقق" rows="3" defaultValue={d['ملاحظة التحقق']||''}/></FormField>{editError&&<p className="form-error" role="alert">{editError}</p>}<div className="modal-actions"><Button type="button" onClick={()=>setEditOpen(false)}>إلغاء</Button><Button type="submit" variant="primary">حفظ بيانات الجهة</Button></div></form></Modal>}
  </>;
}

// ---- «اليوم»: three to five steps, the closest to money first, and the month in one sentence.
const MONTH_NAMES=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const monthTitle=ym=>`${MONTH_NAMES[Number(ym.slice(5,7))-1]} ${ym.slice(0,4)}`;
const STEP_KIND={money:'الأقرب للمال',task:'مهمة متأخرة',deadline:'موعد يقترب',follow:'متابعة طلب',prepare:'طلب قيد التجهيز',apply:'باب مفتوح',case:'حالة تنتظر دعمًا',document:'وثيقة',expected:'نافذة متوقعة'};
const EVENT_TONE={deadline:'red',follow:'teal',task:'sand',document:'amber',case:'rose',season:'teal'};
const inDaysText=n=>n===0?'اليوم':n===1?'غدًا':n===2?'بعد يومين':n<=10?`بعد ${n} أيام`:`بعد ${n} يومًا`;
function useFocus(){
  const [focus,setFocus]=useState(null),[error,setError]=useState('');
  const load=useCallback(()=>api('/api/focus').then(value=>{setFocus(value);setError('');return value;}).catch(e=>{setError(e.message);return null;}),[]);
  useEffect(()=>{load();},[load]);
  return [focus,load,error];
}
function CopyButton({text,label='نسخ'}){
  const [done,setDone]=useState(false);
  const copy=async()=>{try{await navigator.clipboard.writeText(text);setDone(true);setTimeout(()=>setDone(false),1800);}catch{}};
  return <button type="button" className="button copy-button" onClick={copy} aria-live="polite">{done?'نُسخ ✓':label}</button>;
}
function MonthLine({monthly,tone=''}){
  if(!monthly)return null;
  return <div className={`month-line ${tone}`}><p>{monthly.text}</p>{!monthly.empty&&<CopyButton text={monthly.text} label="نسخ السطر"/>}</div>;
}
// A step about a request can be done from «اليوم» itself: mark it sent, or record today's follow-up.
const plusDays=(day,n)=>{const d=new Date(`${day}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
async function quickApplicationUpdate(app,patch,workspace){
  if(app.kind==='manual')return api(`/api/manual-opportunities/${app.id}`,{method:'PUT',body:JSON.stringify(patch)});
  const rec=app.kind==='donor'?workspace.applications?.[String(app.id)]:workspace.opportunityApplications?.[app.id];
  if(!rec)throw new Error('افتح الطلب وحدّثه من صفحته.');
  const {history,capOverride,...rest}=rec,body={...rest,...patch};
  if(app.kind==='donor')return api(`/api/applications/${app.id}`,{method:'PUT',body:JSON.stringify(body)});
  return api(`/api/opportunity-applications/${encodeURIComponent(app.id)}`,{method:'PUT',body:JSON.stringify({...body,windowStatus:rec.windowStatus||'يحتاج تحقق',windowVerifiedBy:rec.windowVerifiedBy||''})});
}
const QUICK={prepare:{label:'أُرسل اليوم',patch:()=>({status:'تم التقديم',date:today()}),done:'سُجّل الطلب مرسلًا اليوم.'},follow:{label:'تابعت اليوم',patch:()=>({nextFollowup:plusDays(today(),14)}),done:'سُجّلت المتابعة؛ يعود الطلب إلى خطواتك بعد أسبوعين إن لم يصل قرار.'}};
function StepCard({step,index,workspace,onDone}){
  const quick=step.app&&QUICK[step.kind],[busy,setBusy]=useState(false),[note,setNote]=useState(null);
  const run=async()=>{setBusy(true);setNote(null);try{await quickApplicationUpdate(step.app,quick.patch(),workspace||{});setNote({tone:'green',text:quick.done});setTimeout(()=>onDone?.(),900);}catch(e){setNote({tone:'red',text:e.message});}finally{setBusy(false);}};
  return <li className={`step-card tone-${step.tone}${index?' is-row':''}`}>
    <span className="step-num" aria-hidden="true">{index+1}</span>
    <div className="step-copy"><span className="step-kind">{STEP_KIND[step.kind]||''}{step.fit?` · ${step.fit}`:''}</span><strong>{countText(step.title)}</strong><small>{countText(step.why)}</small>{note&&<small className={note.tone==='red'?'step-note is-error':'step-note'} role={note.tone==='red'?'alert':'status'}>{note.text}{note.tone==='red'&&<> <a href={step.href}>افتح الطلب</a></>}</small>}</div>
    <div className="step-actions">{quick&&<button type="button" className={`button ${index===0?'primary':'secondary'} step-quick`} disabled={busy} onClick={run}>{busy?'يحفظ…':quick.label}</button>}<a className={`button ${index===0&&!quick?'primary':'secondary'} step-go`} href={step.href} aria-label={`${step.action}: ${countText(step.title)}`}><span>{step.action}</span><Icon name="arrow" size={15}/></a></div>
  </li>;
}
function EventRow({e}){
  const d=new Date(`${e.date}T12:00:00Z`);
  return <a className={`event-row tone-${EVENT_TONE[e.tone]||'sand'}`} href={e.href}>
    <time dateTime={e.date}><b>{d.getUTCDate()}</b><span>{MONTH_NAMES[d.getUTCMonth()]}</span></time>
    <span className="event-copy"><small>{e.kind}</small><strong>{e.title}</strong></span>
    <span className="event-when">{inDaysText(e.daysLeft)}</span>
  </a>;
}
function MiniPipeline({pipeline}){
  const max=Math.max(1,...pipeline.columns.map(c=>c.items.length));
  return <div className="mini-pipe">{pipeline.columns.map(c=><a key={c.key} href={`/applications.html#stage-${c.key}`} className={`mini-pipe-col stage-${c.key}`}><span className="mini-pipe-bar"><i style={{height:`${Math.max(8,c.items.length/max*100)}%`}}/></span><b>{formatNumber(c.items.length)}</b><small>{c.label}</small></a>)}</div>;
}
const FIT_CHOICES=[['high','عالية'],['medium','متوسطة'],['low','ضعيفة'],['none','لا تناسب']];
const FIT_BY_KEY='radar-fit-by';
/** The team settles a funder's fit: one tap per level. The name of who decided is remembered on this device. */
function FitDecision({id,fit,onSaved,compact=false}){
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const save=async level=>{
    let by='';try{by=localStorage.getItem(FIT_BY_KEY)||'';}catch{}
    if(!by){const me=await api('/api/auth/status').catch(()=>null);by=me?.via==='qalbi'&&me.name?me.name:(window.prompt('اسمك (يُسجَّل مع قرار الملاءمة):')||'').trim();if(!by)return;if(me?.via!=='qalbi'){try{localStorage.setItem(FIT_BY_KEY,by);}catch{}}}
    setBusy(level);setError('');
    try{await api(`/api/donors/${id}/fit`,level?{method:'PUT',body:JSON.stringify({level,by})}:{method:'DELETE'});await onSaved?.();}
    catch(e){setError(e.message);}finally{setBusy('');}
  };
  const review=fit?.review;
  return <div className={`fit-decide${compact?' is-compact':''}`}>
    {!compact&&<span className="fit-decide-label">قرار الفريق في الملاءمة{review?<small> · {[review.by,review.at&&formatDate(review.at)].filter(Boolean).join(' · ')}</small>:''}</span>}
    <div className="fit-decide-row" role="group" aria-label="قرار الملاءمة">
      {FIT_CHOICES.map(([k,label])=><button type="button" key={k} className={`fit-choice fit-${k==='none'?'low':k}${review?.level===k?' is-on':''}`} aria-pressed={review?.level===k} disabled={Boolean(busy)} onClick={()=>save(k)}>{busy===k?'…':label}</button>)}
      {review&&!compact&&<button type="button" className="fit-choice is-clear" disabled={Boolean(busy)} onClick={()=>save('')}>إلغاء القرار</button>}
    </div>
    {error&&<p className="form-error" role="alert">{error}</p>}
  </div>;
}
// «سلامة الأرقام»: amounts that break their rule (received above approved, allocations above the gift, a Qalbi
// remaining amount that is not goal minus raised…). Shown only when something is off; each line opens where it is fixed.
function ConsistencyCard(){
  const [data,setData]=useState(null);
  useEffect(()=>{let on=true;api('/api/consistency').then(d=>{if(on)setData(d);}).catch(()=>{});return()=>{on=false;};},[]);
  if(!data?.issues?.length)return null;
  return <Card className="consistency-card" title={`سلامة الأرقام · ${formatNumber(data.issues.length)}`} description="أرقام لا تطابق قاعدتها أو مصدرها. لا يُعدَّل شيء تلقائيًا: افتح كل سطر وصحّحه من مكانه.">
    <ul className="consistency-list">{data.issues.map((i,k)=><li key={k} className={`is-${i.level}`}><span className="consistency-tag">{i.level==='error'?'خطأ':'تنبيه'} · {i.area}</span><span>{i.text}</span>{i.href&&<a href={i.href}>فتح</a>}</li>)}</ul>
  </Card>;
}
function FitReviewQueue({review,reload}){
  if(!review?.total)return null;
  return <Card id="fit-queue" title={`احسم ملاءمة خمس جهات · باقي ${formatNumber(review.total)}`} description="افتح موقع الجهة، ثم احسم بضغطة. كل قرار يحسّن «ابدأ بهذه الجهات» وترشيح الحالات." action={<LinkButton href="/organizations.html?fit=unknown">كل القائمة</LinkButton>}>
    <ul className="fit-queue">{review.items.slice(0,5).map(f=><li key={f.id}>
      <div className="fit-queue-copy"><a href={`/organization.html?id=${f.id}`}><strong>{f.name}</strong></a>{f.fundsWhat&&f.fundsWhat!=='غير معلن'&&<small>{f.fundsWhat}</small>}{f.site&&<a className="fit-queue-site" href={f.site} target="_blank" rel="noopener noreferrer">الموقع <Icon name="external" size={12}/></a>}</div>
      <FitDecision id={f.id} onSaved={reload} compact/>
    </li>)}</ul>
  </Card>;
}
// First visit on this device: three steps on where the work is. Dismissed once, never shown again here.
const WELCOME_KEY='radar-welcome-v1';
const WELCOME_STEPS=[
  {icon:'home',title:'ابدأ يومك من «اليوم»',text:'أول ما تراه هو المتأخر والعاجل، ثم «ابدأ بهذه الجهات»: أنسب الجهات لقلبي ولماذا.'},
  {icon:'building',title:'«الجهات»: من نطلب منه',text:'لكل جهة أين تقف الآن وما ينقصنا لها. احسم ملاءمتها بضغطة، ثم اضغط «ابدأ طلبًا» واربطه بالحالة.'},
  {icon:'send',title:'«التقديمات»: حتى يصل المبلغ',text:'تابع كل طلب من التجهيز إلى القرار، ومهامك في «مهامي». سجّل المبلغ المعتمد والمستلم ليظهر في التقارير.'},
];
function Welcome(){
  const [step,setStep]=useState(()=>{try{return localStorage.getItem(WELCOME_KEY)?-1:0;}catch{return -1;}});
  if(step<0)return null;
  const close=()=>{try{localStorage.setItem(WELCOME_KEY,new Date().toISOString());}catch{}setStep(-1);};
  const s=WELCOME_STEPS[step],last=step===WELCOME_STEPS.length-1;
  return <Modal title={`أهلًا بك في مرصد قلبي · ${step+1} من ${WELCOME_STEPS.length}`} onClose={close}>
    <div className="welcome-step"><Icon name={s.icon} size={28}/><h3>{s.title}</h3><p>{s.text}</p></div>
    <div className="modal-actions"><Button variant="primary" onClick={()=>last?close():setStep(step+1)}>{last?'ابدأ':'التالي'}</Button>{!last&&<Button onClick={close}>تخطَّ</Button>}</div>
  </Modal>;
}
function TodayFocus(props){
  const [focus,reload,error]=useFocus();
  if(error)return <Notice tone="red">تعذّر تحميل خطوات اليوم: {error}</Notice>;
  if(!focus)return <Skeleton kind="today"/>;
  const soon=focus.calendar.events.filter(e=>e.daysLeft<=14).slice(0,6),c=focus.counts;
  return <>
    <section className="focus-hero" aria-labelledby="focus-title">
      <div className="focus-hero-copy">
        <span className="focus-date">{formatDate(focus.today)}</span>
        <h1 id="focus-title">ابدأ من هنا</h1>
        <MonthLine monthly={focus.monthly} tone="on-dark"/>
      </div>
      <div className="focus-hero-art" aria-hidden="true"><HeartArt level={Math.min(1,(c.applications||0)/10)} size={128}/></div>
      <nav className="focus-figures" aria-label="أرقام اليوم">
        {/* A zero says what to do about it, so the first screen never reads as four empty boxes. */}
        {[
          [c.apply,'/organizations.html?standing=apply',`بابها مفتوح الآن (متحقق منها)${c.unverifiedApply?` · ${formatNumber(c.unverifiedApply)} غير متحقق`:''}`,c.unverifiedApply?'لا جهة متحقق منها مفتوحة · راجع غير المتحقق':'لا جهة مفتوحة الآن · يتابعها الرصد'],
          [c.fitHigh,'/index.html#fit-queue','ملاءمتها عالية لقلبي','لم تُحسم ملاءمة بعد · احسم خمسًا اليوم'],
          [c.applications,'/applications.html','طلبات في المسار','لا طلبات بعد · ابدأ أول طلب'],
          [c.cases,'/needs.html#qalbi-cases','حالات تنتظر دعمًا','لا حالات مربوطة من قلبي'],
        ].map(([n,href,label,zero])=><a key={href} href={href}><b className={isZero(n)?'is-zero':undefined}><CountUp value={n}/></b><em>{isZero(n)?zero:label}</em></a>)}
      </nav>
    </section>
    {focus.conflicts>0&&<Notice tone="amber"><strong>{formatNumber(focus.conflicts)} {focus.conflicts===1?'جهة يتعارض':'جهات يتعارض'} فيها الدليل مع الموقع الرسمي.</strong> لا تدخل الترشيح حتى يحسمها الفريق. <a href="/checks.html?view=conflicts">راجع التعارضات</a></Notice>}
    {focus.attention?.length>0&&<section className="focus-attention" aria-labelledby="attention-title">
      <h2 id="attention-title">يحتاج تدخلك</h2>
      <ul>{focus.attention.map(i=><li key={i.kind} className={`attention-item tone-${i.tone}`}><a href={i.href}><span><strong>{countText(i.title)}</strong><small>{countText(i.why)}</small></span><em>{i.action} <Icon name="arrow" size={14}/></em></a></li>)}</ul>
    </section>}
    <section className="focus-steps" aria-labelledby="steps-title">
      <div className="q-sec-head"><div><h2 id="steps-title">خطواتك اليوم</h2><p>مرتبة حسب الأقرب للمال: مبلغ معتمد، ثم مهمة متأخرة أو موعد يقترب، ثم متابعة، ثم باب مفتوح.</p></div></div>
      {focus.steps.length?<ol className="step-list">{focus.steps.map((step,i)=><StepCard key={`${step.kind}-${step.app?.key||i}`} step={step} index={i} workspace={props.workspace} onDone={()=>{reload();props.reloadWorkspace?.();}}/>)}</ol>:<Empty title="لا خطوات عاجلة اليوم" action={<LinkButton href="/organizations.html?fit=high">الجهات الأنسب</LinkButton>}>راجع الجهات الأنسب لقلبي وابدأ طلبًا جديدًا.</Empty>}
    </section>
    {focus.shortlist?.length>0&&<section className="focus-steps focus-shortlist" aria-labelledby="shortlist-title">
      <div className="q-sec-head"><div><h2 id="shortlist-title">ابدأ بهذه الجهات</h2><p>الأنسب لقلبي ممن لم نقدّم لها بعد، ولماذا.</p></div><LinkButton href="/organizations.html">كل الجهات</LinkButton></div>
      <ol className="step-list">{focus.shortlist.map((f,i)=><li key={f.id} className="step-card tone-teal is-row">
        <span className="step-num" aria-hidden="true">{i+1}</span>
        <div className="step-copy"><span className="step-kind">{f.fitLabel}</span><strong>{f.name}</strong><small>{[f.why,f.standing].filter(Boolean).join(' · ')}</small></div>
        <div className="step-actions"><a className="button secondary step-go" href={`/organization.html?id=${f.id}`}>{f.next||'افتح الجهة'}</a></div>
      </li>)}</ol>
    </section>}
    <FitReviewQueue review={focus.review} reload={reload}/>
    <details className="q-disclosure focus-more"><summary>المزيد: القادم خلال أسبوعين، مسار الطلبات، التصاريح، مصادر الرصد، استكمال البيانات</summary><div className="focus-more-body"><div className="focus-grid">
      <Card title="القادم خلال أسبوعين" action={<LinkButton href="/calendar.html">التقويم كاملًا</LinkButton>}>
        {soon.length?<div className="event-list">{soon.map(e=><EventRow key={`${e.date}-${e.kind}-${e.title}`} e={e}/>)}</div>:<Empty title="لا مواعيد خلال أسبوعين">تأتي المواعيد من الطلبات والمهام والوثائق المسجلة.</Empty>}
      </Card>
      <Card title="مسار الطلبات" action={<LinkButton href="/applications.html">فتح المسار</LinkButton>}>
        {focus.pipeline.columns.some(c=>c.items.length)?<MiniPipeline pipeline={focus.pipeline}/>:<Empty title="لا توجد طلبات نشطة" action={<LinkButton href="/index.html#shortlist-title">اختر جهة وابدأ</LinkButton>}>افتح جهة واضغط «ابدأ طلبًا».</Empty>}
        {focus.pipeline.totals.requested>0&&<p className="q-card-line money-line"><span>المطلوب <b>{riyal(focus.pipeline.totals.requested)}</b></span><span className="is-approved">المعتمد <b>{riyal(focus.pipeline.totals.approved)}</b></span><span className="is-received">المستلم <b>{riyal(focus.pipeline.totals.received)}</b></span></p>}
      </Card>
    </div><ConsistencyCard/><TodayDashboard {...props} embedded/></div></details>
  </>;
}

// ---- «متابعة العمليات»: every change and who made it, each request's path, and the opportunities we missed.
const dateTime=iso=>{try{return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{timeZone:'Asia/Riyadh',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(iso));}catch{return String(iso||'');}};
const riyadhDay=iso=>{try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date(iso));}catch{return '';}};
const riyadhTime=iso=>{try{return new Intl.DateTimeFormat('ar-SA-u-nu-latn',{timeZone:'Asia/Riyadh',hour:'numeric',minute:'2-digit'}).format(new Date(iso));}catch{return '';}};
const ACTION_WORD={create:'إضافة',update:'تعديل',delete:'حذف',allocate:'تخصيص',unallocate:'إلغاء تخصيص',import:'استيراد','import-study':'استيراد دراسة',restore:'استعادة',merge:'دمج',verify:'تحقق',review:'مراجعة',upload:'رفع ملف',dismiss:'استبعاد','approve-change':'اعتماد','email-sent':'إرسال بالبريد',fit:'تحديد الملاءمة','fit-cleared':'إلغاء تحديد الملاءمة'};
const KIND_WORD={donor:'جهة من الدليل',auto:'فرصة مرصودة',manual:'فرصة مسجلة'};
function Operations(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[tab,setTab]=useState(()=>['grants','missed'].includes(location.hash.slice(1))?location.hash.slice(1):'activity'),[who,setWho]=useState(''),[type,setType]=useState(''),[query,setQuery]=useState('');
  useEffect(()=>{api('/api/operations').then(setData).catch(e=>setError(e.message));},[]);
  useEffect(()=>{history.replaceState(null,'',`#${tab}`);},[tab]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!data)return <Skeleton kind="list"/>;
  const c=data.counts,types=[...new Map(data.activity.map(a=>[a.type,a.typeLabel])).entries()];
  const activity=data.activity.filter(a=>(!who||a.by===who)&&(!type||a.type===type)&&(!query||`${a.summary} ${a.typeLabel} ${a.by}`.includes(query)));
  // A day written by one account names it once, in the day's heading.
  const soloBy=activity.reduce((days,a)=>{const day=riyadhDay(a.at);days[day]=day in days&&days[day]!==a.by?'':a.by;return days;},{});
  const grants=data.grants.filter(g=>!query||`${g.funder} ${g.title} ${g.caseName} ${g.caseCode} ${g.owner}`.includes(query));
  const missed=data.missed.items.filter(m=>!query||`${m.title} ${m.funder}`.includes(query));
  const TabBtn=({id,label,count})=><button type="button" role="tab" aria-selected={tab===id} className={`ops-tab${tab===id?' active':''}`} onClick={()=>setTab(id)}>{label} <span className="q-count">{formatNumber(count)}</span></button>;
  return <>
    <PageTitle title="متابعة العمليات" description="ما سُجّل ومن سجّله."/>
    <section className="q-figures four" aria-label="ملخص الطلبات"><FigureTile value={c.open} label="طلبات جارية"/><FigureTile value={c.accepted} label="مقبولة"/><FigureTile value={c.rejected} label="مرفوضة"/><FigureTile value={c.missed} label="فرص فائتة"/></section>
    <div className="ops-tabs" role="tablist"><TabBtn id="activity" label="سجل العمليات" count={c.activity}/><TabBtn id="grants" label="تقدم كل منحة" count={c.grants}/><TabBtn id="missed" label="الفرص الفائتة" count={c.missed}/></div>
    <div className="filter-panel"><SearchBox value={query} onChange={setQuery} placeholder="ابحث باسم جهة أو حالة أو موظف"/>{tab==='activity'&&<><select value={who} onChange={e=>setWho(e.target.value)} aria-label="من قام بالعملية"><option value="">كل الأشخاص</option>{data.people.map(p=><option key={p} value={p}>{p}</option>)}</select><select value={type} onChange={e=>setType(e.target.value)} aria-label="نوع العملية"><option value="">كل الأنواع</option>{types.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></>}</div>
    {tab==='activity'&&(activity.length?<ShowMore className="ops-log" items={activity} limit={40}>{(a,i)=>{const day=riyadhDay(a.at),first=!i||riyadhDay(activity[i-1].at)!==day,solo=soloBy[day];return <React.Fragment key={`${a.at}-${i}`}>
      {first&&<h3 className="ops-day">{formatDate(day)}{solo&&<span className="ops-who">{solo}</span>}</h3>}
      <div className="ops-row"><time dateTime={a.at}>{riyadhTime(a.at)}</time><span className="ops-what"><Tag tone="muted">{a.typeLabel||'عملية'}</Tag> {ACTION_WORD[a.action]||a.action} {a.summary&&`· ${a.summary}`}{!solo&&<span className="ops-who"> · {a.by}</span>}</span></div></React.Fragment>;}}</ShowMore>:<Empty title="لا عمليات تطابق الاختيار" action={<Button onClick={()=>{setQuery('');setWho('');setType('');}}>عرض كل العمليات</Button>}>غيّر الشخص أو النوع أو كلمة البحث.</Empty>)}
    {tab==='grants'&&(grants.length?<ShowMore className="ops-grants" items={grants} limit={20}>{g=><article className="ops-grant" key={g.key}>
      <header><div><a href={g.href}><strong>{g.funder}</strong></a><small>{KIND_WORD[g.kind]}{g.title&&g.title!==g.funder?` · ${g.title}`:''}{g.owner?` · المسؤول: ${g.owner}`:''}</small></div><Tag tone={stageTone(g.status)}>{stageText(g.status)}</Tag></header>
      <p className="ops-grant-line">{g.caseName?<>الحالة: <b>{g.caseCode?`${g.caseCode} · `:''}{g.caseName}</b></>:<span className="is-warn">غير مرتبط بحالة</span>}{g.daysInStage!==null&&<> · في هذه المرحلة منذ {countLabel(g.daysInStage,'يوم',true)}</>}{g.sentOn&&<> · أُرسل {formatDate(g.sentOn)}</>}</p>
      <p className="ops-grant-line">المطلوب {g.requested!=null?sar(g.requested):'غير مسجل'} · المعتمد {g.approved!=null?sar(g.approved):'—'} · المستلم {g.received!=null?sar(g.received):'—'}{g.receivedOn&&` (${formatDate(g.receivedOn)})`}{g.qalbiStatus&&<> · في قلبي: {g.qalbiStatus==='approved'?'معتمدة':g.qalbiStatus==='pending'?'بانتظار الاعتماد':g.qalbiStatus==='rejected'?'مرفوضة':g.qalbiStatus}</>}</p>
      {g.timeline.length>0?<details className="ops-timeline"><summary>المسار ({formatNumber(g.timeline.length)})</summary><ol>{g.timeline.map((t,i)=><li key={i}><time>{dateTime(t.at)}</time>{t.by&&<span className="ops-who">{t.by}</span>}<span>{t.parts.map(p=>`${p.field}: ${p.from?`${p.from} ← `:''}${p.to||'—'}`).join(' · ')}</span></li>)}</ol></details>:<small className="q-muted">لم يُسجَّل تغيير على هذا الطلب بعد.</small>}
    </article>}</ShowMore>:<Empty title={query?'لا نتائج مطابقة':'لا طلبات مسجلة'} action={query?<Button onClick={()=>setQuery('')}>مسح البحث</Button>:<LinkButton href="/opportunities.html">الفرص المرصودة</LinkButton>}>{query?'جرّب اسمًا آخر.':'ابدأ من فرصة وحدّث مرحلتها إلى «قيد التجهيز».'}</Empty>)}
    {tab==='missed'&&<>{missed.length?<ShowMore className="ops-missed" items={missed} limit={20}>{m=><article className="ops-grant is-missed" key={`${m.kind}-${m.href}`}><header><div><a href={m.href}><strong>{m.title}</strong></a><small>{KIND_WORD[m.kind]}{m.funder&&m.funder!==m.title?` · ${m.funder}`:''}</small></div><Tag tone="red">انتهى {formatDate(m.deadline)}</Tag></header><p className="ops-grant-line">حالتنا عند الإغلاق: <b>{stageText(m.status)}</b>{m.firstSeen&&<> · رُصدت {formatDate(m.firstSeen)}{m.daysAvailable!==null&&` (كان أمامنا ${countLabel(m.daysAvailable,'يوم')})`}</>} · قبل {countLabel(m.daysAgo,'يوم',true)}{m.url&&<> · <a href={m.url} target="_blank" rel="noopener noreferrer">المصدر <Icon name="external" size={12}/></a></>}</p></article>}</ShowMore>:<Empty title="لا فرص فائتة">لم ينتهِ موعد مسجل لفرصة قبل أن نقدّم عليها.</Empty>}
      {(data.missed.undated.auto+data.missed.undated.manual)>0&&<p className="form-hint">لا تُحسب هنا {countLabel(data.missed.undated.auto+data.missed.undated.manual,'فرصة')} بلا موعد إغلاق مسجل؛ لا يُحكم على فرصة بأنها فاتت دون موعد معلن.</p>}</>}
  </>;
}

// Who used the radar, when, and what they changed. The server sends it to the Qalbi administrator only.
const ROLE_WORD={admin:'مدير',monitor:'موظف رصد',viewer:'متابعة'};
function UsageLog(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[days,setDays]=useState('30'),[who,setWho]=useState('others');
  useEffect(()=>{let on=true;api(`/api/usage?days=${days}`,{fresh:true}).then(d=>{if(on){setData(d);setError('');}}).catch(e=>{if(on)setError(e.message);});return()=>{on=false;};},[days]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!data)return <Skeleton kind="list"/>;
  const others=data.people.filter(p=>!p.me),mine=data.people.find(p=>p.me),single=data.people.find(p=>p.key===who);
  const people=single?[single]:who==='all'?data.people:others,keys=new Set(people.map(p=>p.key)),entries=data.entries.filter(e=>keys.has(e.key));
  const sum=key=>people.reduce((n,p)=>n+p[key],0);
  const pageName=id=>names[id]||EXTRA_PAGES[id]||id;
  return <>
    <PageTitle title="سجل الاستخدام" description="من دخل المرصد، ومتى، وماذا عدّل."/>
    <div className="filter-panel">
      <select value={who} onChange={e=>setWho(e.target.value)} aria-label="الأشخاص"><option value="others">الجميع ما عداي</option><option value="all">الجميع</option>{data.people.map(p=><option key={p.key} value={p.key}>{p.name}{p.me?' (أنت)':''}</option>)}</select>
      <select value={days} onChange={e=>setDays(e.target.value)} aria-label="المدة"><option value="7">آخر 7 أيام</option><option value="30">آخر 30 يومًا</option><option value="90">آخر 90 يومًا</option><option value="180">آخر 180 يومًا</option></select>
    </div>
    <section className="q-figures" aria-label="ملخص الاستخدام"><FigureTile value={people.length} label={who==='others'?'استخدموا المرصد غيرك':'استخدموا المرصد'}/><FigureTile value={sum('visits')} label="زيارات"/><FigureTile value={sum('changes')} label="تعديلات محفوظة"/></section>
    {people.length>0&&<section className="usage-people" aria-label="الأشخاص">{people.map(p=><article className="ops-grant" key={p.key}><header><div><strong>{p.name}{p.me?' (أنت)':''}</strong>{ROLE_WORD[p.role]&&<small>{ROLE_WORD[p.role]}</small>}</div><Tag tone={p.changes?'green':'muted'}>{p.changes?`عدّل ${formatNumber(p.changes)}`:'تصفّح فقط'}</Tag></header>
      <p className="ops-grant-line">آخر استخدام: <b>{formatDate(riyadhDay(p.lastAt))}، {riyadhTime(p.lastAt)}</b></p><p className="ops-grant-line">عدد الزيارات: {formatNumber(p.visits)} · أيام الاستخدام: {formatNumber(p.days)}</p></article>)}</section>}
    {entries.length?<ShowMore key={`${who}-${days}`} className="ops-log usage-log" items={entries} limit={30}>{(e,i)=>{const day=riyadhDay(e.at),first=!i||riyadhDay(entries[i-1].at)!==day,from=riyadhTime(e.at),to=riyadhTime(e.until);return <React.Fragment key={`${e.key}-${e.at}-${i}`}>
      {first&&<h3 className="ops-day">{formatDate(day)}</h3>}
      <div className="ops-row usage-row"><time dateTime={e.at}>{from}</time><div className="ops-what"><span className="ops-who">{e.name}</span>{e.kind==='visit'?<> · {e.device}{e.signedIn&&' · سجّل الدخول'}{to!==from&&` · حتى ${to}`}</>:' · تعديلات محفوظة'}
        {e.pages.length>0&&<small>الصفحات: {e.pages.map(pageName).join('، ')}</small>}
        {e.changes.length>0?<ul>{e.changes.map((c,n)=><li key={n}><time dateTime={c.at}>{riyadhTime(c.at)}</time> {ACTION_WORD[c.action]||c.action} {c.typeLabel}{c.summary&&`: ${c.summary}`}</li>)}</ul>:<small>لم يُحفظ أي تعديل.</small>}</div></div></React.Fragment>;}}</ShowMore>
      :<Empty title={who==='others'?'لم يستخدم المرصد أحد غيرك':'لا استخدام مسجل'} action={who==='others'&&mine?<Button onClick={()=>setWho('all')}>عرض استخدامي</Button>:null}>في المدة المختارة.</Empty>}
    <p className="form-hint">{data.recordingSince?`الزيارات مسجلة منذ ${formatDate(riyadhDay(data.recordingSince))}؛ وما قبله تظهر منه التعديلات المحفوظة فقط.`:'لم تُسجل زيارة بعد.'} تُحذف الزيارة بعد {formatNumber(data.keepDays)} يومًا. لا يظهر هنا من لم يدخل أبدًا. هذه الصفحة لمدير لوحة قلبي فقط.</p>
  </>;
}

// The year's expected grant rounds, from the log of past ones. Health and region sort and inform; they hide nothing.
function ExpectedRounds({items}){
  const [view,setView]=useState('');
  const VIEWS={health:w=>w.health,repeated:w=>w.times>=2,near:w=>w.opensIn<=60},shown=view?items.filter(VIEWS[view]):items;
  if(!items.length)return null;
  return <Card title={`تقويم المنح المتوقع · ${formatNumber(items.length)}`} description="مواعيد متوقعة من دورات سابقة، ولم تُعلن بعد. تحقق من الجهة قبل الاعتماد عليها.">
    <div className="cycle-filter"><FilterChips label="تقويم المنح" value={view} onChange={v=>setView(v===view?'':v)} options={[['','الكل'],['near','خلال 60 يومًا',items.filter(VIEWS.near).length],['repeated','تكررت',items.filter(VIEWS.repeated).length],['health','تذكر الصحة',items.filter(VIEWS.health).length]]}/></div>
    <ShowMore key={view} className="cycle-list" items={shown} limit={10}>{w=><a key={`${w.key}-${w.from}`} className="cycle-row round-row" href={w.href}><span className={`fit-badge fit-${w.times>=2||!w.times?'high':'unknown'}`}>{w.strength}</span><span><strong>{w.name}</strong><small>{formatDate(w.from)} إلى {formatDate(w.to)}</small>{w.past.length>0&&<small>سبق أن فتحت: {w.past.map(p=>formatDate(p.from)).join('، ')}</small>}{(w.health||w.region||w.tracks)&&<small>{[w.health&&'تذكر الصحة',w.region&&`المناطق: ${w.region}`,w.tracks].filter(Boolean).join(' · ')}</small>}</span><Icon name="arrow" size={14}/></a>}</ShowMore>
  </Card>;
}
// ---- «أرشيف الإعلانات»: every announcement in the log, open and past. Nothing is hidden by sector or region.
function ArchivePage(){
  const [items,setItems]=useState(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[view,setView]=useState('');
  useEffect(()=>{api('/api/announcements').then(setItems).catch(e=>setError(e.message));},[]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!items)return <Skeleton kind="calendar"/>;
  const years=[...new Set(items.map(r=>r.from.slice(0,4)))],VIEWS={open:r=>r.status!=='مغلقة',health:r=>r.health,...Object.fromEntries(years.map(y=>[y,r=>r.from.startsWith(y)]))};
  const shown=items.filter(r=>(!view||VIEWS[view](r))&&(!query||textSearch([r.funder,r.title,r.tracks,r.region],query)));
  return <>
    <PageTitle title="أرشيف الإعلانات" description="إعلانات المنح المفتوحة والسابقة، كما نُشرت للعامة أو سجّلها الفريق."/>
    <section className="opp-list-section" aria-label="الإعلانات">
      <div className="opp-toolbar"><SearchBox value={query} onChange={setQuery} placeholder="ابحث عن جهة أو مجال أو منطقة"/></div>
      <FilterChips label="تصفية الإعلانات" value={view} onChange={v=>setView(v===view?'':v)} options={[['','الكل',items.length],['open','مفتوحة وقادمة',items.filter(VIEWS.open).length],['health','تذكر الصحة',items.filter(VIEWS.health).length],...years.map(y=>[y,y,items.filter(VIEWS[y]).length])]}/>
      <p className="q-count-line">{formatNumber(shown.length)} من {formatNumber(items.length)} إعلانًا</p>
    </section>
    {shown.length?<Card><ShowMore key={`${view}|${query}`} className="cycle-list" items={shown} limit={20}>{r=><div key={r.id} className="cycle-row round-row"><span className={`fit-badge fit-${r.status==='مغلقة'?'unknown':'high'}`}>{r.status}</span><span><strong>{r.funder}</strong>{r.title&&<small>{r.title}</small>}<small>{formatDate(r.from)} إلى {formatDate(r.to)}</small>{(r.health||r.region||r.tracks)&&<small>{[r.health&&'تذكر الصحة',r.region&&`المناطق: ${r.region}`,r.tracks].filter(Boolean).join(' · ')}</small>}<span className="round-links">{r.url&&<a className="inline-link" href={r.url} target="_blank" rel="noopener noreferrer">رابط التقديم <Icon name="external" size={14}/></a>}{r.page&&r.page!==r.url&&<a className="inline-link" href={r.page} target="_blank" rel="noopener noreferrer">الإعلان <Icon name="external" size={14}/></a>}</span></span></div>}</ShowMore></Card>:<Empty title="لا توجد إعلانات تطابق البحث">جرّب كلمة أخرى أو خفّف التصفية.</Empty>}
  </>;
}
// ---- «التقويم»: every recorded date of the next 90 days, and the yearly windows funders announce on their own sites.
function CalendarPage(){
  const [focus,,error]=useFocus();
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!focus)return <Skeleton kind="calendar"/>;
  const {events,seasons,cycles,expected}=focus.calendar,thisMonth=Number(focus.today.slice(5,7));
  const byMonth=events.reduce((acc,e)=>{const k=e.date.slice(0,7);(acc[k]=acc[k]||[]).push(e);return acc;},{});
  const order=[...seasons.slice(thisMonth-1),...seasons.slice(0,thisMonth-1)].filter(m=>m.funders.length);
  const undated=cycles.filter(c=>!c.months.length);
  return <>
    <PageTitle title="التقويم" description="مواعيد الأشهر الثلاثة القادمة." action={<LinkButton href="/archive.html">أرشيف الإعلانات</LinkButton>}/>
    <Card title="الأشهر الثلاثة القادمة" description="مواعيد الإغلاق، والمتابعات، والمهام، وانتهاء الوثائق، ومواعيد الحالات، وبدء دورات الجهات.">
      {events.length?Object.entries(byMonth).map(([ym,list])=><section key={ym} className="cal-month"><h3>{monthTitle(ym)} <span className="q-count">{formatNumber(list.length)}</span></h3><div className="event-list">{list.map(e=><EventRow key={`${e.date}-${e.kind}-${e.title}`} e={e}/>)}</div></section>):<Empty title="لا مواعيد في الأشهر الثلاثة القادمة">تأتي المواعيد من الطلبات والمهام والوثائق المسجلة.</Empty>}
    </Card>
    <ExpectedRounds items={expected}/>
    <Card title="مواسم الجهات خلال السنة" description="الأشهر التي تذكرها الجهة نفسها في موقعها لدورة سنوية. يصلكم تنبيه قبل بدء الشهر بثلاثين يومًا ثم بسبعة أيام.">
      {order.length?<><div className="season-grid">{order.map(m=><div key={m.month} className={`season-cell has${m.month===thisMonth?' is-now':''}`}>
        <header><b>{m.name}</b><span className="q-count">{formatNumber(m.funders.length)}</span>{m.month===thisMonth&&<small>هذا الشهر</small>}</header>
        <ul>{m.funders.slice(0,4).map(f=><li key={f.id}><a href={f.href} className={`fit-dot fit-${f.fit}`}>{f.name}</a></li>)}{m.funders.length>4&&<li className="q-muted">و{formatNumber(m.funders.length-4)} أخرى</li>}</ul>
      </div>)}</div>{order.length<12&&<p className="q-muted">لا دورات معلنة في بقية أشهر السنة.</p>}</>:<Empty title="لا مواسم معلنة بعد">تظهر هنا الأشهر التي تذكرها الجهات في مواقعها لدوراتها السنوية.</Empty>}
    </Card>
    {undated.length>0&&<Card title={`دورات معلنة بلا شهر محدد · ${formatNumber(undated.length)}`} description="كما كتبتها الجهة في موقعها، دون تحويلها إلى تاريخ.">
      <ShowMore className="cycle-list" items={undated} limit={6}>{c=><a key={c.id} className="cycle-row" href={c.href}><span className={`fit-badge fit-${c.fit}`}>{c.fit==='high'?'عالية':c.fit==='medium'?'متوسطة':'غير محسومة'}</span><span><strong>{c.name}</strong><small>{c.cycle}</small></span><Icon name="arrow" size={14}/></a>}</ShowMore>
    </Card>}
  </>;
}

// ---- Application pipeline: مجهّز ← مُرسل ← قيد المراجعة ← مقبول / مرفوض.
function ReportMonthLine(){
  const [focus]=useFocus();
  if(!focus)return null;
  return <section className="report-month" aria-label="سطر الشهر"><span className="eyebrow">سطر الشهر لمجلس الإدارة والمانحين</span><MonthLine monthly={focus.monthly}/><small className="q-muted">من الطلبات التي سجّل الفريق تاريخها ومبالغها، والتبرعات المستلمة هذا الشهر فقط.</small></section>;
}
function PipelineBoard({pipeline:{columns,totals},onOpen}){
  return <section className="pipe-board-wrap" aria-label="مسار الطلبات">
    {totals.requested+totals.approved+totals.received>0&&<dl className="pipe-totals"><div className="is-requested"><dt>المطلوب</dt><dd>{riyal(totals.requested)}</dd></div><div className="is-approved"><dt>المعتمد</dt><dd>{riyal(totals.approved)}</dd></div><div className="is-received"><dt>المستلم فعليًا</dt><dd>{riyal(totals.received)}</dd></div></dl>}
    <div className="pipe-board">{columns.map((c,i)=><section key={c.key} id={`stage-${c.key}`} className={`pipe-col stage-${c.key}${c.items.length?'':' is-empty'}`}>
      <header><span className="pipe-step">{i<3?i+1:'✓'}</span><b>{c.label}</b><span className="q-count">{formatNumber(c.items.length)}</span></header>
      {c.items.length?c.items.map(a=><button type="button" key={a.key} className="pipe-card" onClick={()=>onOpen(a.key)}>
        <strong>{a.funder}</strong>{a.title!==a.funder&&<small>{a.title}</small>}
        <span className="pipe-meta">{[a.date&&formatDate(a.date),a.approved?`معتمد ${riyal(a.approved)}`:a.requested?`مطلوب ${riyal(a.requested)}`:'',a.reason&&`السبب: ${a.reason}`].filter(Boolean).join(' · ')}</span>
      </button>):<p className="pipe-empty">لا طلبات</p>}
    </section>)}</div>
  </section>;
}

// ---- Suggested funders for one Qalbi case, and a request letter without anything that identifies the patient.
function CaseFunders({match,onClose}){
  const [letter,setLetter]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const draft=async f=>{setBusy(String(f.id));setError('');try{const r=await api(`/api/focus/letter?case=${encodeURIComponent(match.caseId)}&funder=${encodeURIComponent(f.id)}`);setLetter({funder:f,text:r.text});}catch(e){setError(e.message);}finally{setBusy('');}};
  const download=()=>{const blob=new Blob([letter.text],{type:'text/plain;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`خطاب-${match.code}-${letter.funder.name}.txt`;a.click();URL.revokeObjectURL(a.href);};
  return <Modal title={`جهات مقترحة · ${match.label}`} onClose={onClose}>
    <p className="q-muted">الحالة <span dir="ltr">{match.code}</span> · المتبقي {riyal(match.remaining)}{match.urgent?' · عاجلة':''}. الجهات مرتبة حسب ملاءمتها: تموّل العلاج أولًا ثم الصحة، من دراسة مواقعها الرسمية.</p>
    {error&&<Notice tone="red">{error}</Notice>}
    {letter?<div className="letter-view">
      <div className="letter-head"><button type="button" className="button" onClick={()=>setLetter(null)}><Icon name="arrow" size={15}/> الجهات</button><strong>مسودة خطاب إلى {letter.funder.name}</strong></div>
      <Notice tone="green">لا يذكر الخطاب اسم المريض ولا بياناته. أكمل ما بين الأقواس [ ] قبل الإرسال، وراجع المرفقات.</Notice>
      <textarea className="letter-text" readOnly value={letter.text} rows={18} aria-label="نص الخطاب"/>
      <div className="action-group"><CopyButton text={letter.text} label="نسخ الخطاب"/><Button onClick={download}>تنزيل ملف نصي</Button>{letter.funder.applicationUrl&&<a className="button primary" href={letter.funder.applicationUrl} target="_blank" rel="noopener noreferrer">قناة التقديم <Icon name="external" size={14}/></a>}</div>
    </div>:match.funders.length?<ol className="match-list">{match.funders.map(f=><li key={f.id} className="match-row">
      <div><a href={`/organization.html?id=${f.id}`} className="match-name">{f.name}</a>
        <div className="q-chip-row"><span className={`fit-badge fit-${f.fit.level}`}>{f.fit.label}</span><Chip tone="teal">{f.why}</Chip>{f.standing==='apply'&&<Chip tone="solid">بابها مفتوح</Chip>}{f.channel&&<Chip tone="sand">{f.channel}</Chip>}</div>
        {f.missing.length>0&&<small className="match-missing">ينقصك: {f.missing.slice(0,3).join('، ')}{f.missing.length>3?` و${f.missing.length-3} أخرى`:''}</small>}
      </div>
      <div className="action-group"><a className="button primary" href={`/application-file.html?case=${encodeURIComponent(match.caseId)}&funder=${encodeURIComponent(f.id)}`}>جهّز ملف التقديم كاملًا</a><Button onClick={()=>draft(f)} disabled={Boolean(busy)}>{busy===String(f.id)?'…':'الخطاب فقط'}</Button></div>
    </li>)}</ol>:<Empty>لا توجد جهة مدروسة تموّل العلاج أو الصحة بعد.</Empty>}
  </Modal>;
}

// ---- The monthly report for the board: printable; «حفظ PDF» from the browser's print dialog.
function lastMonths(today,n=12){const out=[];let [y,m]=today.slice(0,7).split('-').map(Number);for(let i=0;i<n;i++){out.push(`${y}-${String(m).padStart(2,'0')}`);m--;if(!m){m=12;y--;}}return out;}
/** A number of a printed report: same tile as the screens, without the counting motion. */
const Kpi=({value,money,children})=><div className={isZero(value)?'is-zero':undefined}><b>{money?riyal(value):formatNumber(value)}</b><span>{children}</span></div>;
function BoardReport(){
  const params=new URLSearchParams(location.search);
  const [month,setMonth]=useState(()=>/^\d{4}-\d{2}$/.test(params.get('month')||'')?params.get('month'):''),[r,setR]=useState(null),[error,setError]=useState('');
  useEffect(()=>{setR(null);setError('');api(`/api/board-report${month?`?month=${month}`:''}`).then(setR).catch(e=>setError(e.message));},[month]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!r)return <Skeleton kind="report"/>;
  const q=r.qalbi,[y]=r.month.split('-');
  const pick=v=>{setMonth(v);history.replaceState(null,'',`/board.html?month=${v}`);};
  return <article className="board-report">
    <div className="board-tools no-print">
      <label className="sort-select">الشهر<select value={r.month} onChange={e=>pick(e.target.value)}>{lastMonths(r.generatedOn).map(m=><option key={m} value={m}>{monthTitle(m)}</option>)}</select></label>
      <Button variant="primary" onClick={()=>window.print()}>طباعة / حفظ PDF</Button>
    </div>
    <header className="board-head"><span className="eyebrow">جمعية رعاية مرضى القلب (قلبي)</span><h1>تقرير {r.name} {y} لمجلس الإدارة</h1><p className="board-line">{r.line.text}</p></header>
    {r.cover&&<section className="board-cover" aria-label="الأرقام الثلاثة">
      <div><span>حصّلنا من المنح</span><b>{riyal(r.cover.received.amount)}</b><small>استُلم فعليًا من {countLabel(r.cover.received.count,'طلب مقبول',true)}</small></div>
      <div><span>في المسار</span><b>{riyal(r.cover.pipeline.amount)}</b><small>{countLabel(r.cover.pipeline.count,'طلب ينتظر')} رد الجهة{r.cover.pipeline.unpriced?` (${formatNumber(r.cover.pipeline.unpriced)} بلا مبلغ مسجل)`:''}{r.cover.pipeline.preparing?` · ${formatNumber(r.cover.pipeline.preparing)} قيد التجهيز`:''}</small></div>
      <div><span>فرص متاحة الآن</span><b>{formatNumber(r.cover.opportunities.total)}</b><small>{countLabel(r.cover.opportunities.funders,'جهة بابها مفتوح')} (متحقق منها) · {countLabel(r.cover.opportunities.monitored+r.cover.opportunities.manual,'فرصة مرصودة لم نتقدم لها')}</small></div>
      <p>{r.cover.asOf&&r.cover.asOf!==r.generatedOn?<>المحصّل وما في المسار حتى نهاية الشهر {formatDate(r.cover.asOf)}، والفرص المتاحة كما في {formatDate(r.generatedOn)}.</>:<>حتى {formatDate(r.generatedOn)}.</>} من سجلات مسار الطلبات والمرصد؛ التفاصيل في الصفحات التالية.</p>
    </section>}
    <section className="board-sec board-break"><h2>منصة قلبي</h2>
      {q?<div className="board-kpis">
        <Kpi value={q.donations.total} money>تبرعات مدفوعة في الموقع ({formatNumber(q.donations.count)})</Kpi>
        <Kpi value={q.grants.approvedAmount} money>منح جهات اعتُمدت ({formatNumber(q.grants.approved)})</Kpi>
        <Kpi value={q.cases.funded}>حالات اكتمل تمويلها</Kpi>
        <Kpi value={q.cases.completed}>حالات تمّ علاجها</Kpi>
        <Kpi value={q.cases.added}>حالات جديدة نُشرت</Kpi>
        <Kpi value={q.now.raising}>حالات تجمع الآن{q.now.urgent?` (${formatNumber(q.now.urgent)} عاجلة)`:''}</Kpi>
        <Kpi value={q.now.remaining} money>المتبقي لاكتمال الحالات المفتوحة</Kpi>
      </div>:<p className="q-muted">{r.qalbiStatus==='off'?'الربط مع منصة قلبي غير مفعّل، فلا تظهر أرقام المنصة هنا.':'تعذّر جلب أرقام منصة قلبي الآن؛ أعد المحاولة لاحقًا.'}</p>}
      {q&&<small className="q-muted">تبرعات الموقع فقط؛ ما جُمع عبر المتجر يدخل في مجموع كل حالة ولا يُفصَّل شهريًا هنا.</small>}
    </section>
    <section className="board-sec"><h2>مرصد المنح</h2>
      <div className="board-kpis">
        <Kpi value={r.sent.length}>طلبات قُدّمت هذا الشهر</Kpi>
        <Kpi value={r.accepted.length}>طلبات قُبلت</Kpi>
        <Kpi value={r.rejected.length}>طلبات رُفضت</Kpi>
        <Kpi value={r.openApplications}>طلبات تنتظر الرد الآن</Kpi>
        <Kpi value={r.totals.approved} money>إجمالي المعتمد في المسار</Kpi>
        <Kpi value={r.totals.received} money>إجمالي المستلم فعليًا</Kpi>
      </div>
      {r.sent.length>0&&<><h3>الطلبات المقدمة</h3><table className="board-table"><thead><tr><th>الجهة</th><th>التاريخ</th><th>المطلوب</th></tr></thead><tbody>{r.sent.map((a,i)=><tr key={i}><td>{a.funder}</td><td>{formatDate(a.date)}</td><td>{a.requested?riyal(a.requested):'—'}</td></tr>)}</tbody></table></>}
      {r.accepted.length>0&&<><h3>الطلبات المقبولة</h3><table className="board-table"><thead><tr><th>الجهة</th><th>المعتمد</th><th>المستلم</th></tr></thead><tbody>{r.accepted.map((a,i)=><tr key={i}><td>{a.funder}</td><td>{a.approved?riyal(a.approved):'—'}</td><td>{a.received?riyal(a.received):'—'}</td></tr>)}</tbody></table></>}
      {r.rejected.length>0&&<><h3>الطلبات المرفوضة</h3><ul className="board-list">{r.rejected.map((a,i)=><li key={i}><b>{a.funder}</b>{a.reason?` — ${a.reason}`:''}</li>)}</ul></>}
      <p className="q-muted">في الدليل {countLabel(r.funders.total,'جهة')}: {formatNumber(r.funders.high)} ملاءمتها عالية، و{formatNumber(r.funders.apply)} بابها مفتوح الآن (متحقق منها فقط){r.funders.unverifiedApply?`؛ و${formatNumber(r.funders.unverifiedApply)} يقول موقعها إن بابها مفتوح ولم يعتمدها أحد من الفريق، فلا تُحسب`:''}.</p>
    </section>
    <footer className="board-foot">أُعدّ من مرصد قلبي ومنصة قلبي في {formatDate(r.generatedOn)}. الأرقام مما سجّله الفريق والمنصة فقط، دون بيانات المتبرعين أو المرضى.</footer>
  </article>;
}

// ---- «ملف التقديم كاملًا»: one case to one funder, printable. Nothing is sent from here.
function ApplicationFile(){
  const params=new URLSearchParams(location.search),[f,setF]=useState(null),[error,setError]=useState('');
  useEffect(()=>{api(`/api/application-file?case=${encodeURIComponent(params.get('case')||'')}&funder=${encodeURIComponent(params.get('funder')||'')}`).then(setF).catch(e=>setError(e.message));},[]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!f)return <Skeleton kind="report"/>;
  const b=f.budget;
  const download=()=>{const blob=new Blob([f.letter],{type:'text/plain;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`خطاب-${f.case.code}-${f.funder.name}.txt`;a.click();URL.revokeObjectURL(a.href);};
  return <article className="board-report app-file">
    <div className="board-tools no-print">
      <Button variant="primary" onClick={()=>window.print()}>طباعة / حفظ PDF</Button>
      <CopyButton text={f.letter} label="نسخ الخطاب"/><Button onClick={download}>تنزيل الخطاب</Button>
      {f.channel.url&&<a className="button" href={f.channel.url} target="_blank" rel="noopener noreferrer">قناة التقديم <Icon name="external" size={14}/></a>}
    </div>
    <header className="board-head"><span className="eyebrow">جمعية رعاية مرضى القلب (قلبي) · ملف التقديم</span><h1>{f.case.label} <span dir="ltr">({f.case.code})</span></h1>
      <p className="board-line">إلى {f.funder.officialName||f.funder.name}{f.case.urgent?' · حالة عاجلة':''}{f.case.deadline?` · الموعد المستهدف ${formatDate(f.case.deadline)}`:''}</p></header>
    <section className={`board-sec file-verdict ${f.ready?'is-ready':'is-missing'}`}><h2>{f.ready?'جاهز للتقديم':'قبل التقديم'}</h2>
      {f.ready?<p><b>{f.verdict.label}</b></p>:<p>أكمل هذه البنود، وكل بند يفتح مكان إصلاحه:</p>}
      {f.todo.length>0&&<ol className="board-list">{f.todo.map((t,i)=><li key={i}>{t.href?<a href={t.href}>{t.text}</a>:t.text}</li>)}</ol>}
      {f.verdict.ready.length>0&&<p className="q-muted">مستوفى: {f.verdict.ready.join('، ')}</p>}
    </section>
    <section className="board-sec"><h2>١. خطاب الطلب</h2><pre className="file-letter">{f.letter}</pre></section>
    <section className="board-sec"><h2>٢. الميزانية بصيغة الجهة</h2>
      <table className="board-table"><tbody>
        {b.rows.map(r=><tr key={r.label}><td>{r.label}</td><td>{riyal(r.amount)}</td></tr>)}
        {b.reference&&<tr><td>القيمة المرجعية لدى الجهة{b.reference.item?` (${b.reference.item})`:''}</td><td>{riyal(b.reference.amount)}{b.reference.unit?` — ${b.reference.unit}`:''}</td></tr>}
        {b.requested!==null&&<tr className="is-total"><td><b>المطلوب من الجهة</b></td><td><b>{riyal(b.requested)}</b></td></tr>}
        {b.gap>0&&<tr><td>الفرق من مصدر آخر</td><td>{riyal(b.gap)}</td></tr>}
      </tbody></table>
      <small className="q-muted">{b.note}{b.rows[0]?` المصدر: ${b.rows[0].source}.`:''}{b.reference?.note?` ${b.reference.note}`:''}</small>
    </section>
    <section className="board-sec"><h2>٣. إجابات الجمعية</h2>
      {f.answers.length?f.answers.map(a=><div key={a.key} className="file-answer"><h3>{a.label} <Chip tone={a.approved?'teal':'warn'}>{a.approved?`معتمدة${a.approvedBy?` · ${a.approvedBy}`:''}`:'مسودة — تُعتمد قبل الإرسال'}</Chip></h3><p>{a.text}</p></div>):<p className="q-muted">لا إجابات في بنك الإجابات بعد.</p>}
    </section>
    <section className="board-sec"><h2>٤. المرفقات التي تطلبها الجهة</h2>
      {f.attachments.length?<table className="board-table"><thead><tr><th>المطلوب</th><th>الحالة</th><th>الوثيقة</th></tr></thead><tbody>{f.attachments.map((a,i)=><tr key={i}><td>{a.requirement}</td><td>{a.status}</td><td>{a.documents.length?a.documents.map(d=>d.url?<a key={d.url} href={d.url} target="_blank" rel="noopener noreferrer">{d.name}{d.period?` (${d.period})`:''}</a>:<span key={d.name}>{d.name}</span>):a.fix?<a href={a.fix} className="no-print">أضفها</a>:'—'}</td></tr>)}</tbody></table>
        :<p className="q-muted">لم تُسجّل الوثائق التي تطلبها هذه الجهة بعد؛ راجع صفحتها الرسمية.</p>}
    </section>
    <section className="board-sec"><h2>٥. التقديم</h2>
      <p>القناة: <b>{f.channel.label}</b>{f.channel.url&&<> · <a href={f.channel.url} target="_blank" rel="noopener noreferrer" dir="ltr">{f.channel.url}</a></>}</p>
      {f.channel.cycle&&<p className="q-muted">الدورة: {f.channel.cycle}</p>}{f.channel.deadline&&<p className="q-muted">الموعد: {f.channel.deadline}</p>}{f.channel.notes&&<p className="q-muted">{f.channel.notes}</p>}
      <ol className="board-list">{f.steps.map((s,i)=><li key={i}>{s}</li>)}</ol>
    </section>
    <footer className="board-foot">{f.privacy} يقدّمه {f.submittedBy}. أُعدّ في {formatDate(f.generatedOn)} من سجلات المرصد ومنصة قلبي فقط.</footer>
  </article>;
}

// ---- «لوحة المدير التنفيذي»: where we stand, what threatens us, what we don't know, what to do this week.
const CHECK_STATUS={open:'مفتوح الآن',seasonal:'موسمي',closed:'مغلق','not-stated':'غير معلن'},CHECK_YN={yes:'نعم',no:'لا',unclear:'غير واضح'};
/** «تحقق الجهات»: the official-site check of every funder, the high-fit conditions, and directory conflicts. */
function FunderChecks(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[view,setView]=useState(new URLSearchParams(location.search).get('view')||'all'),[q,setQ]=useState('');
  useEffect(()=>{api('/api/funder-checks').then(setData).catch(e=>setError(e.message));},[]);
  if(error)return <Notice tone="red">تعذّر تحميل التقرير: {error}</Notice>;
  if(!data)return <Skeleton kind="list"/>;
  const s=data.summary,views=[['all','الكل',s.total],['ready','تحقق شروط الملاءمة العالية',s.highReady],['conflicts','تعارض مع الدليل',s.conflicts],['restricted','مقيّدة جغرافيًا',s.restricted],['failed','فشل الفحص',s.failed],['not-checked','لم يُفحص',s.notChecked]];
  const match={all:()=>true,ready:r=>r.highReady,conflicts:r=>r.conflicts.length>0,restricted:r=>r.scope?.excludesRiyadh,failed:r=>r.checkStatus==='failed','not-checked':r=>r.checkStatus==='not-checked'}[view]||(()=>true);
  const rows=data.rows.filter(match).filter(r=>!q.trim()||r.name.includes(q.trim()));
  return <><PageTitle title="تحقق الجهات" description="نتيجة فحص كل جهة من موقعها الرسمي." action={<a className="button" href="/api/funder-checks.csv" download>تنزيل الجدول</a>}/>
    <section className="q-figures" aria-label="ملخص الفحص">
      <FigureTile value={s.checkedOk} label="فُحصت بنجاح"/><FigureTile value={s.failed} label="فشل فحصها"/><FigureTile value={s.notChecked} label="لم تُفحص بعد"/><FigureTile value={s.highReady} label="تحقق شروط الملاءمة العالية"/><FigureTile value={s.conflicts} label="تعارض مع الدليل"/>
    </section>
    {!data.monitorHealth?.working&&<Notice tone="amber">لم ينجح فحص أي مصدر آلي خلال آخر ٧٢ ساعة. الصفحات تبقى ظاهرة بآخر بياناتها.</Notice>}
    <div className="filter-panel"><SearchBox value={q} onChange={setQ} placeholder="ابحث باسم الجهة"/><FilterChips label="عرض" options={views} value={view} onChange={setView}/><span className="filter-count">{countLabel(rows.length,'جهة')}</span></div>
    <div className="check-list">{rows.slice(0,300).map(r=><article key={r.id} className={`card check-row${r.conflicts.length?' has-conflict':''}`}>
      <div className="dir-title-row"><a className="org-name" href={`/organization.html?id=${r.id}`}>{r.name}</a>{r.no&&<small className="q-muted">م {r.no}</small>}<Tag tone={r.checkStatus==='ok'?'green':r.checkStatus==='failed'?'red':'muted'}>{r.checkStatus==='ok'?'فُحص':r.checkStatus==='failed'?'فشل الفحص':'لم يُفحص'}</Tag>{r.highReady&&<Tag tone="green">تحقق الشروط الثلاثة</Tag>}</div>
      <dl className="check-facts"><div><dt>تموّل العلاج أو الصحة</dt><dd>{CHECK_YN[r.funds]}</dd></div><div><dt>تقبل جمعية في الرياض</dt><dd>{CHECK_YN[r.riyadh]}</dd></div><div><dt>حالة التقديم</dt><dd>{CHECK_STATUS[r.status]}</dd></div><div><dt>النطاق الجغرافي</dt><dd>{r.scope?.label||'غير معلن'}</dd></div><div><dt>تاريخ الفحص</dt><dd>{r.checkedAt?formatDate(r.checkedAt):'—'}</dd></div></dl>
      <p className="q-muted">{r.applicationUrl&&<><a href={r.applicationUrl} target="_blank" rel="noopener noreferrer">رابط التقديم <Icon name="external" size={12}/></a> · </>}{r.basisUrl?<a href={r.basisUrl} target="_blank" rel="noopener noreferrer">الصفحة التي بُني عليها الحكم <Icon name="external" size={12}/></a>:'لا صفحة رسمية'}{r.failure&&` · سبب الفشل: ${r.failure}`}</p>
      {!r.highReady&&r.unmet.length>0&&r.checkStatus!=='not-checked'&&<p className="q-muted">ينقصها للملاءمة العالية: {r.unmet.join('، ')}</p>}
      {r.conflicts.map((c,i)=><Notice key={i} tone="amber">تعارض: {c}</Notice>)}
    </article>)}</div>
    {!rows.length&&<Empty title="لا جهات في هذا العرض" action={(q||view!=='all')?<Button onClick={()=>{setQ('');setView('all');}}>عرض كل الجهات</Button>:undefined}>{q||view!=='all'?'غيّر البحث أو العرض المختار.':'تظهر هنا نتائج فحص المواقع الرسمية.'}</Empty>}
    {rows.length>300&&<p className="q-muted">يظهر أول ٣٠٠؛ نزّل الجدول للقائمة كاملة.</p>}
  </>;
}

// ---- «تحتاج تحقق»: what the monitor detected, waiting for a named team member. Nothing here is counted or alerted.
const REVIEW_NAME_KEY='qalbi-reviewer-name';
function ChangeDecision({change,onDone}){
  const [mode,setMode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [form,setForm]=useState({title:change.newLinks?.[0]?.title||'',opportunityUrl:change.newLinks?.[0]?.url||change.url,windowStatus:'',deadline:'',by:localStorage.getItem(REVIEW_NAME_KEY)||'',note:''});
  const set=k=>e=>setForm(f=>({...f,[k]:e.target.value}));
  const submit=async decision=>{setBusy(true);setError('');try{localStorage.setItem(REVIEW_NAME_KEY,form.by);await api(`/api/monitor/changes/${change.id}`,{method:'POST',body:JSON.stringify({...form,decision})});onDone();}catch(e){setError(e.message);}finally{setBusy(false);}};
  if(!mode)return <div className="q-chip-row"><Button variant="primary" onClick={()=>setMode('approve')}>اعتمد كفرصة</Button><Button onClick={()=>setMode('dismiss')}>استبعد</Button><a className="button secondary" href={change.url} target="_blank" rel="noopener noreferrer">افتح المصدر <Icon name="external" size={12}/></a></div>;
  return <form className="review-form" onSubmit={e=>{e.preventDefault();submit(mode);}}>
    {mode==='approve'&&<>
      <label>عنوان الفرصة كما في المصدر<input required value={form.title} onChange={set('title')}/></label>
      <label>رابط الفرصة في المصدر الرسمي<input required type="url" dir="ltr" value={form.opportunityUrl} onChange={set('opportunityUrl')}/></label>
      <label>حالة التقديم كما يعلنها المصدر<select required value={form.windowStatus} onChange={set('windowStatus')}><option value="">اختر</option><option>مفتوح</option><option>موسمي</option><option>مغلق</option></select></label>
      <label>الموعد النهائي (إن كان معلنًا)<input type="date" value={form.deadline} onChange={set('deadline')}/></label>
    </>}
    {mode==='dismiss'&&<label>سبب الاستبعاد<input value={form.note} onChange={set('note')} placeholder="مثال: خبر عام لا يتضمن فرصة"/></label>}
    <label>اسم من راجع المصدر<input required value={form.by} onChange={set('by')}/></label>
    {error&&<Notice tone="red">{error}</Notice>}
    <div className="q-chip-row"><Button variant="primary" type="submit" disabled={busy}>{busy?'جارٍ الحفظ…':mode==='approve'?'اعتمد':'استبعد'}</Button><Button type="button" onClick={()=>setMode('')}>إلغاء</Button></div>
  </form>;
}
function ReviewQueue(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[tick,setTick]=useState(0);
  useEffect(()=>{api('/api/review').then(setData).catch(e=>setError(e.message));},[tick]);
  if(error)return <Notice tone="red">تعذّر تحميل القائمة: {error}</Notice>;
  if(!data)return <Skeleton kind="list"/>;
  return <><PageTitle title="تحتاج تحقق" description="ما رصده الفحص ولم يتحقق منه أحد بعد."/>
    <section className="q-figures" aria-label="ملخص"><FigureTile value={data.changes.length} label="تغيير في صفحة جهة"/><FigureTile value={data.opportunities.length} label="فرصة مرصودة لم تُعتمد"/><FigureTile value={data.decided.length} label="قرار سابق"/></section>
    <h2 className="q-section-title">تغييرات في صفحات الجهات</h2>
    {data.changes.length?<div className="check-list">{data.changes.map(c=><article key={c.id} className="card check-row">
      <div className="dir-title-row"><strong>{c.sourceName}</strong>{c.priority&&<Tag tone="teal">مصدر أولوية</Tag>}<small className="q-muted">رُصد {formatDate(c.detectedAt)}</small></div>
      {c.added?.length>0&&<><p className="q-muted">نص جديد في الصفحة:</p><ul className="change-added">{c.added.map((t,i)=><li key={i}>{t}</li>)}</ul></>}
      {c.newLinks?.length>0&&<p className="q-muted">روابط جديدة: {c.newLinks.map((l,i)=><span key={i}>{i>0&&' · '}<a href={l.url} target="_blank" rel="noopener noreferrer">{l.title||l.url}</a></span>)}</p>}
      <ChangeDecision change={c} onDone={()=>setTick(t=>t+1)}/>
    </article>)}</div>:<Empty title="لا تغييرات بانتظار المراجعة">يُقارن الفحص اليومي نصوص المنح والتقديم في كل صفحة بآخر فحص لها.</Empty>}
    <h2 className="q-section-title">فرص رصدها الفحص الآلي</h2>
    {data.opportunities.length?<div className="check-list">{data.opportunities.map(o=><article key={o.id} className="card check-row">
      <div className="dir-title-row"><strong>{o.title}</strong><small className="q-muted">{o.sourceName}{o.publishedOn?` · تاريخ النشر في المصدر ${formatDate(o.publishedOn)}`:''} · رصده الفحص {formatDate(o.firstSeen)}</small></div>
      {o.excerpt&&<p className="q-muted">{o.excerpt}</p>}
      <p className="q-muted">الحالة المستنتجة آليًا: {o.detectedWindowStatus||'يحتاج تحقق'} · الموعد: {o.deadline?formatDate(o.deadline):'غير معلن'}</p>
      <div className="q-chip-row"><a className="button primary" href={`/opportunities.html#auto-${encodeURIComponent(o.id)}`}>راجعها واعتمدها</a><a className="button secondary" href={o.opportunityUrl||o.sourceUrl} target="_blank" rel="noopener noreferrer">المصدر <Icon name="external" size={12}/></a></div>
    </article>)}</div>:<Empty title="لا فرص بانتظار الاعتماد">تظهر هنا الفرص التي يرصدها الفحص الآلي.</Empty>}
    {data.decided.length>0&&<details className="q-howto"><summary><b>قرارات سابقة ({formatNumber(data.decided.length)})</b></summary><ul>{data.decided.map(c=><li key={c.id}>{c.sourceName}: {c.status} — {c.decidedBy} في {formatDate(c.decidedAt)}{c.note?` (${c.note})`:''}</li>)}</ul></details>}
  </>;
}
// ---- Source status: last check of every automatic source and the priority sources' daily success rate.
const SOURCE_RESULT={success:'نجح','error':'فشل','blocked-by-robots':'الموقع يمنع الفحص الآلي','page-blocked':'الصفحة محجوبة أو فارغة','never-checked':'لم يُفحص بعد','manual-only':'مراجعة يدوية'};
function SourceStatus(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[view,setView]=useState('priority'),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  const load=()=>api('/api/monitor/sources').then(setData).catch(e=>setError(e.message));
  useEffect(()=>{load();},[]);
  const run=async()=>{setBusy(true);setMsg('');try{const r=await api('/api/monitor/refresh',{method:'POST'});setMsg(r.message||'بدأ الفحص. حدّث الصفحة بعد دقائق.');}catch(e){setMsg(e.message);}finally{setBusy(false);}};
  if(error)return <Notice tone="red">تعذّر تحميل حالة المصادر: {error}</Notice>;
  if(!data)return <Skeleton kind="list"/>;
  const p=data.priority,rows=data.sources.filter(r=>view==='priority'?r.priority:view==='failed'?!r.manualOnly&&!r.okToday:view==='manual'?r.manualOnly:true);
  return <><PageTitle title="حالة المصادر" description="آخر فحص لكل مصدر يتابعه المرصد." action={<Button variant="primary" onClick={run} disabled={busy||data.running}>{data.running?'الفحص جارٍ…':busy?'جارٍ البدء…':'شغّل الفحص الآن'}</Button>}/>
    {msg&&<Notice tone="teal">{msg}</Notice>}
    <section className="q-figures" aria-label="ملخص">
      <FigureTile value={p.rate} unit="٪" label={`نجاح مصادر الأولوية اليوم (الهدف ${formatNumber(p.target)}٪)`}/>
      <FigureTile value={p.succeeded} label={`من ${formatNumber(p.total)} مصدر أولوية نجح فحصه`}/>
      <FigureTile value={data.all.succeeded} label={`من ${formatNumber(data.all.total)} مصدرًا آليًا نجح اليوم`}/>
      <FigureTile value={data.all.manual} label="مصدر للمراجعة اليدوية"/>
    </section>
    {p.rate<p.target&&<Notice tone="amber">نسبة نجاح مصادر الأولوية اليوم {formatNumber(p.rate)}٪، أقل من الهدف {formatNumber(p.target)}٪. راجع المصادر الفاشلة أدناه.</Notice>}
    <p className="q-muted">آخر جولة فحص: {data.lastRunAt?formatDate(data.lastRunAt):'لم تُشغَّل بعد'}</p>
    <div className="filter-panel"><FilterChips label="عرض" options={[['priority','مصادر الأولوية'],['failed','لم تنجح اليوم'],['manual','يدوية'],['all','الكل']]} value={view} onChange={setView}/><span className="filter-count">{countLabel(rows.length,'مصدر')}</span></div>
    <div className="check-list">{rows.slice(0,300).map(r=><article key={r.id} className={`card check-row is-source${!r.manualOnly&&!r.okToday?' has-conflict':''}`}>
      <div className="dir-title-row"><a className="org-name" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}</a>{r.priority&&<Tag tone="teal">أولوية</Tag>}<Tag tone={r.manualOnly||r.lastResult==='never-checked'?'muted':r.okToday?'green':'red'}>{r.manualOnly?'يدوي':r.okToday?'نجح اليوم':SOURCE_RESULT[r.lastResult]||'فشل'}</Tag></div>
      <dl className="check-facts"><div><dt>آخر محاولة</dt><dd>{r.lastAttemptAt?formatDate(r.lastAttemptAt):'—'}</dd></div><div><dt>آخر نجاح</dt><dd>{r.lastSuccessAt?formatDate(r.lastSuccessAt):'—'}</dd></div><div><dt>إخفاقات متتالية</dt><dd>{formatNumber(r.consecutiveFailures)}</dd></div></dl>
      {(r.error||r.manualReason)&&<p className="q-muted">{r.manualReason||r.error}</p>}
    </article>)}</div>
  </>;
}
function DirectorView(){
  const [d,setD]=useState(null),[error,setError]=useState('');
  useEffect(()=>{api('/api/director').then(setD).catch(e=>setError(e.message));},[]);
  if(error)return <Notice tone="red">{error}</Notice>;
  if(!d)return <Skeleton kind="report"/>;
  const r=d.reality;
  return <article className="board-report director">
    <div className="board-tools no-print"><Button variant="primary" onClick={()=>window.print()}>طباعة / حفظ PDF</Button></div>
    <header className="board-head"><span className="eyebrow">جمعية رعاية مرضى القلب (قلبي)</span><h1>أين نحن من أول منحة؟</h1>
      <p className="board-line">{d.current<0?'اكتمل الطريق: استُلمت أول منحة عبر المرصد.':`${formatNumber(d.roadDone)} من ${formatNumber(d.road.length)} خطوات مكتملة. الخطوة الحالية: ${d.road[d.current].label}.`}</p></header>
    <section className="board-sec"><h2>الطريق إلى أول منحة</h2>
      <ol className="road">{d.road.map((s,i)=><li key={s.key} className={s.done?'is-done':i===d.current?'is-now':''}>
        <span className="road-mark" aria-hidden="true">{s.done?'✓':formatNumber(i+1)}</span>
        <div><strong>{s.label}</strong><small>{s.done?'مكتملة':i===d.current?'الخطوة الحالية':'لاحقًا'} · {countText(s.detail)}</small>{i===d.current&&<a href={s.href} className="no-print">{s.action}</a>}</div>
      </li>)}</ol>
    </section>
    <section className="board-sec"><h2>هذا الأسبوع: ما يصنع الفرق</h2>
      {d.week.length?<ol className="board-list week-list">{d.week.map((w,i)=><li key={i}><a href={w.href}><b>{countText(w.text)}</b></a><small>{countText(w.why)}</small></li>)}</ol>:<p className="q-muted">لا خطوات مقترحة الآن.</p>}
    </section>
    <section className="board-sec"><h2>إنذار مبكر</h2>
      {d.warnings.length?<ul className="warn-list">{d.warnings.map((w,i)=><li key={i} className={`is-${w.level}`}><span className="warn-level">{w.level==='high'?'عاجل':'انتبه'}</span><div><a href={w.href}><b>{countText(w.title)}</b></a><small>{countText(w.why)}</small></div></li>)}</ul>:<p>لا إنذارات: كل المؤشرات سليمة.</p>}
    </section>
    <section className="board-sec"><h2>الواقع: أبواب مفتوحة أم علاقات؟</h2>
      <div className="board-kpis">
        <Kpi value={r.studied}>جهات دُرست مواقعها الرسمية</Kpi>
        <Kpi value={r.treatment}>تموّل العلاج ({formatNumber(r.treatmentApply)} بابها مفتوح)</Kpi>
        <Kpi value={r.apply}>يمكن التقديم لها الآن</Kpi>
        <Kpi value={r.contact+r.nosite}>بالتواصل المباشر فقط</Kpi>
      </div>
      {r.contact+r.nosite>r.apply&&<p className="q-muted">أغلب الجهات لا تعلن بابًا للتقديم: الطريق إليها علاقة يبنيها الفريق، والمرصد يرتب من نتصل به أولًا.</p>}
    </section>
    {d.unknowns.length>0&&<section className="board-sec"><h2>ما لا نعرفه بعد</h2>
      <table className="board-table"><tbody>{d.unknowns.map(u=><tr key={u.label}><td><a href={u.href}>{u.label}</a></td><td><b>{formatNumber(u.count)}</b> من {formatNumber(u.of)}</td></tr>)}</tbody></table>
    </section>}
    <footer className="board-foot">{d.basis} أُعدّ في {formatDate(d.generatedOn)}{d.lastTeamActivity?` · آخر نشاط للفريق ${formatDate(d.lastTeamActivity)}`:''}.</footer>
  </article>;
}

// ---- Documents that end soon, on top of the documents page.
function DocumentAlerts(){
  const [focus]=useFocus();
  const alerts=focus?.alerts||[];
  if(!alerts.length)return null;
  return <section className="doc-alerts" aria-label="وثائق تنتهي قريبًا">{alerts.map(a=><article key={a.id} className={`doc-alert${a.daysLeft<0?' is-expired':''}`}>
    <Icon name="document" size={18}/><span><strong>{a.name}</strong><small>{a.daysLeft<0?`انتهت في ${formatDate(a.expiresAt)}`:`تنتهي ${inDaysText(a.daysLeft)} (${formatDate(a.expiresAt)})`}{a.askedBy?` · تطلبها ${countLabel(a.askedBy,'جهة')}`:''}</small></span>
  </article>)}</section>;
}

createRoot(document.getElementById('root')).render(<App/>);
