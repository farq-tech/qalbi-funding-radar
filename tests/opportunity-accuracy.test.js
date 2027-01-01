// How opportunities are ordered, matched to Qalbi and read from their announcements.
const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../monitor')._test,cycles=require('../lib/cycles'),focus=require('../lib/focus');
const today='2026-12-29';

test('order: open, seasonal, undated, closed; suitable before nearer inside a state',async()=>{
  const {compareOpportunities}=await import('../src/opportunity-state.js');
  const e=(title,state,item={})=>({state,item:{title,...item}}),open='مفتوح';
  const list=[e('closed-old','مغلق',{deadline:'2026-01-01'}),e('closed-new','مغلق',{deadline:'2026-12-01'}),e('undated','يحتاج تحقق'),e('other-illness',open,{deadline:'2026-12-30',fitPriority:9}),e('out',open,{deadline:'2026-12-30',fitPriority:1,regionFit:{out:true}}),e('hint',open,{deadline:'2026-12-30',fitPriority:2,regionFit:{hint:'مكة'}}),e('later',open,{deadline:'2027-01-07',fitPriority:2}),e('sooner',open,{deadline:'2027-01-02',fitPriority:2}),e('season','موسمي')];
  assert.deepEqual(list.sort(compareOpportunities).map(x=>x.item.title),['sooner','later','hint','other-illness','out','season','undated','closed-new','closed-old']);
});

test('fit: another illness is not heart treatment, and a health track counts as health',()=>{
  assert.equal(m.enrichQalbiFit({title:'دعم غسيل الكلى لغير السعوديين'}).fitPriority,9);
  assert.equal(m.enrichQalbiFit({title:'دعم غسيل الكلى ومرضى القلب'}).fitPriority,1);
  assert.equal(m.enrichQalbiFit({title:'استقبال طلبات المنح',excerpt:'المسارات: التعليم، الصحة. نص'}).fitPriority,1);
  assert.equal(m.enrichQalbiFit({title:'استقبال طلبات المنح',excerpt:'المسارات: التعليم. نص عن الصحة'}).fitPriority,2);
});

test('region: a named region without Riyadh is out; one known only from past rounds is a question',()=>{
  const round=(id,region)=>({id,funder:'مؤسسة المثال الخيرية',region,from:`2025-0${id}-01`,to:`2025-0${id}-09`});
  const page=id=>`https://almonasib.sa/x/${id}`,funder='المثال';
  assert.equal(cycles.regionOf({funder,page:page(1)},[round('1','مكة')]).out,true);
  assert.equal(cycles.regionOf({funder,page:page(1)},[round('1','الرياض، مكة')]).out,false);
  assert.deepEqual(cycles.regionOf({funder,page:page(2)},[round('1','مكة'),round('2')]),{out:false,region:'',hint:'مكة'});
  assert.equal(cycles.regionOf({funder,page:page(3)},[round('1','مكة'),round('2','الرياض')]).hint,'');
});

const item=(id,extra)=>({id,title:`فرصة ${id}`,sourceName:id,deadline:'2027-01-02',windowStatus:'يحتاج تحقق',fitPriority:2,...extra});
const steps=(monitored,opportunityApplications={})=>focus.todaySteps({events:focus.calendar({monitored,db:{opportunityApplications},today,rounds:[]}).events,today});
test('today: suitable windows that can include Riyadh, best fit first, without waiting for an approval',()=>{
  const list=[item('kidney',{fitPriority:9,deadline:'2026-12-30'}),item('out',{regionFit:{out:true}}),item('hint',{fitPriority:1,deadline:'2026-12-30',regionFit:{hint:'مكة'}}),item('general',{deadline:'2026-12-30'}),item('health',{fitPriority:1}),item('later',{openingDate:'2027-01-01'})];
  const got=steps(list);
  assert.deepEqual(got.map(s=>s.href.split('auto-')[1]),['health','general','hint']);
  assert.equal(got[0].action,'افتح وقدّم');assert.match(got[2].action,/الرياض/);
  assert.equal(steps([list[0]],{kidney:{status:'قيد التجهيز'}}).length,1); // the team took it up
  for(const status of ['لا يناسبنا','تم التقديم'])assert.deepEqual(steps([list[4]],{health:{status}}),[]);
});

test('open window: by the source at once; the team can still say otherwise',()=>{
  const open=(o,r)=>focus.isOpenWindow(o,r,today);
  assert.equal(open(item('a')),true);
  assert.equal(open(item('a'),{windowStatus:'يحتاج تحقق'}),true);
  assert.equal(open(item('a'),{windowStatus:'مغلق'}),false);
  assert.equal(open(item('a',{deadline:'2026-12-28',windowStatus:'مفتوح'})),false);
  assert.equal(open(item('a',{deadline:null})),false);
  assert.equal(open(item('a',{deadline:null,windowStatus:'مفتوح'})),true);
  assert.equal(open(item('a',{openingDate:'2027-01-01'})),false);
});

test('alert: every open suitable opportunity in one message, with no approval',()=>{
  const list=[item('a'),item('b',{deadline:'2026-12-30'}),item('past',{deadline:'2026-12-28'}),item('kidney',{fitPriority:9}),item('out',{regionFit:{out:true}}),item('closed',{windowStatus:'مغلق'}),item('approved'),item('dismissed')];
  const db={opportunityApplications:{approved:{windowStatus:'مفتوح',windowVerifiedBy:'سارة'},dismissed:{status:'لا يناسبنا'}}};
  const due=focus.openToAlert({monitored:list,db,today});
  assert.deepEqual(due.map(x=>x.id),['b','a']);
  const edited=focus.openToAlert({monitored:[item('a')],db:{opportunityApplications:{a:{teamDeadline:'2027-01-05'}}},today})[0];
  assert.equal(edited.deadline,'2027-01-05');assert.equal(edited.key,due[1].key); // an edited deadline is not a new alert
  const two=focus.openMessage(due),one=focus.openMessage(due.slice(0,1));
  assert.equal(two.title,'فرصتان مفتوحتان تناسبان قلبي');assert.equal(two.url,'/opportunities.html');
  assert.match(one.body,/b تغلق غدًا/);assert.match(one.url,/#auto-b$/);
});

test('deadlines: more wordings are read; a start alone or a date without a year is never made into one',()=>{
  const d=m.extractExplicitDeadline;
  assert.equal(d('نهاية التقديم الخميس 15/01/2026م'),'2026-01-15');
  assert.equal(d('بداية التقديم 04 / 01 / 2026م نهاية التقديم 15 / 01 / 2026م'),'2026-01-15');
  assert.equal(d('استقبال الطلبات من 27 ديسمبر إلى 7 يناير 2027'),'2027-01-07');
  assert.ok(!d('التقديم من 5 يناير 2027'));
  assert.ok(!d('آخر موعد للتقديم 7 يناير'));
  assert.equal(m.yearlessDeadline('آخر موعد للتقديم 7 يناير'),'7 يناير');
  assert.equal(m.yearlessDeadline('آخر موعد للتقديم 7 يناير 2027'),'');
});

test('fund calendar: closed after 2026 until a newer calendar or an open product page is seen',()=>{
  const grant={title:'منحة المصروفات التشغيلية',sourceName:'صندوق دعم الجمعيات',opportunityUrl:'https://asf.gov.sa/ar/services/regular-grant-products/3',windowStatus:'يحتاج تحقق'},now=new Date('2027-01-05T09:00:00Z');
  const status=(options,extra)=>m.asfCalendarWindow({...grant,...extra},{now,...options})?.status;
  assert.equal(status({}),'مغلق');
  assert.equal(status({newestCalendar:2026}),'مغلق');
  assert.equal(status({newestCalendar:2027}),'يحتاج تحقق');
  assert.equal(status({},{windowStatus:'مفتوح'}),'يحتاج تحقق');
  assert.equal(m.asfCalendarWindow(grant,{now:new Date('2026-06-05T09:00:00Z')}).status,'مفتوح');
});

test('an announcement of the calendar itself is not listed as an opportunity',()=>{
  const {isUsefulOpportunity}=require('../monitor');
  const at=id=>({sourceId:'grant-announcements',title:'x',opportunityUrl:`https://almonasib.sa/x/${id}`});
  assert.equal(isUsefulOpportunity(at('122')),false);
  assert.equal(isUsefulOpportunity(at('99999')),true);
});

test('alert: a call is told when it appears, before it opens or without a closing date, and only once it is news',()=>{
  const list=[item('soon',{openingDate:'2027-01-01'}),item('undated',{deadline:null,firstSeen:'2026-12-28T10:00:00Z'}),item('old',{deadline:null,firstSeen:'2026-11-01T10:00:00Z'}),item('open'),item('closed',{deadline:null,windowStatus:'مغلق',firstSeen:'2026-12-28T10:00:00Z'}),item('kidney',{openingDate:'2027-01-01',fitPriority:9}),item('dismissed',{openingDate:'2027-01-01'})];
  const got=focus.announcedToAlert({monitored:list,db:{opportunityApplications:{dismissed:{status:'لا يناسبنا'}}},today});
  assert.deepEqual(got.map(x=>x.key),['new|soon','new|undated']);
  const message=focus.announcedMessage(got);
  assert.match(message.body,/soon تفتح بعد 3 أيام · undated دون موعد إغلاق معلن/);assert.match(focus.announcedMessage(got.slice(0,1)).url,/#auto-soon$/);
  assert.deepEqual(Object.keys(focus.CLOSING_REMINDERS).map(Number),[0,1,3,7]);
});

test('a deadline converted from Hijri says so in the alert and in Today, unless the team set the date',()=>{
  const list=[item('a',{deadlineHijri:'24 رجب 1448هـ'})];
  const body=(db={})=>focus.openMessage(focus.openToAlert({monitored:list,db,today})).body;
  assert.match(body(),/محوّل من الهجري/);
  assert.doesNotMatch(body({opportunityApplications:{a:{teamDeadline:'2027-01-02'}}}),/الهجري/);
  assert.match(steps(list)[0].why,/محوّل من 24 رجب 1448هـ/);
});
