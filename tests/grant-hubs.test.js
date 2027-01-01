'use strict';
// Grant calls read from الروزنامة, جزيل, مرصد المناسب and the National Center's circulars, and one round joined from several pages.
const test = require('node:test'), assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-hubs-'));
process.env.MONITOR_HOST_INTERVAL_MS = '0';
const hubs = require('../lib/grant-hubs'), monitor = require('../monitor');
const { riyadhDate } = require('../lib/core');
const plus = n => riyadhDate(new Date(Date.now() + n * 86400000)), dmy = d => d.split('-').reverse().join('/');

const roz = (slug, title, label) => `<div class="block_actitvit"><label class="finishid_label current_label">\n ${label} </label><h3>\n<a href="https://rznamnukhba.org/scholarships/${slug}"> ${title} </a></h3></div>`;
const rozPage = (title, from, to, apply, region = 'جميع مناطق المملكة العربية السعودية') => `<h3>${title}</h3><div><p>تفاصيل المنحة</p></div><div class="d-flex flex-wrap border-top"></div><li><span class="tit_ol"> تاريخ بداية المنحة </span> <strong> ${from} </strong></li><li><span> تاريخ نهاية المنحة </span><strong>${to}</strong></li><li><span> المنطقة </span><strong>${region}</strong></li><a href="${apply}" class="b"> رابط التسجيل في المنحة <i></i></a>`;
const jaz = (id, donor, title, status) => `<a href="/grants/${id}?internal=true" class="grant-card"><span class="grant-card-donor-name">${donor}</span><span class="grant-status is">${status}</span><h3 class="grant-card-title">${title}</h3></a>`;
const jazPage = '<span>حجم المنحة : <strong>47500</strong></span><span>13 منطقة</span><a href="https://ngo.jazeel.net.sa/#/F/1" class="gd">تقدم عبر جزيل</a><div class="gd-about-text whitespace-pre-line">فرصة لسداد الفواتير العلاجية للمحتاجين</div>';
const mar = list => `<div id="app" data-page="${JSON.stringify({ props: { observatory: { recent: list } } }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;
const cir = (slug, title, date) => `<article class="dga-kc__card" data-title="x"><h3 class="dga-kc__card-title">${title}</h3><span class="dga-kc__date"> ${date} </span><a href="/system/files/${slug}.pdf">تحميل</a><a href="/ar/circulars/${slug}">عرض</a></article>`;

test('dates: full Gregorian ones only, with a range inside one month read as two', () => {
  assert.deepEqual(hubs.datesOf('استقبال 11–19 نوفمبر 2026'), ['2026-11-11', '2026-11-19']);
  assert.deepEqual(hubs.datesOf('٢٠٢٦/١٠/٢٠ إلى 2026/10/22'), ['2026-10-20', '2026-10-22']);
  assert.deepEqual(hubs.datesOf('25/07/1448هـ الموافق03/01/2027م'), ['2027-01-03']);
  assert.deepEqual(hubs.datesOf('25/07/1448هـ، 31/02/2027، 5 مارس'), []);
});

test('roznamah: current calls with the funder named; directories and scholarships dropped', () => {
  const list = hubs.parseRoznamah(roz('a', 'تُعلن مؤسسة المثال الأهلية عن موعد استقبال طلبات المَنْح', 'حالية') + roz('b', 'دليل المؤسسات والجهات المانحة', 'حالية') + roz('c', 'تعلن مؤسسة المثال عن فتح باب التقديم على المنح الدراسية', 'حالية') + roz('d', 'يعلن وقف قديم عن منحة', 'منتهية'));
  assert.deepEqual(list.map(i => [i.call, i.closed]), [[true, false], [false, false], [false, false], [true, true]]);
  const call = hubs.roznamahDetail(rozPage(list[0].title, '27/12/2026', '31/12/2026', 'https://portal.example.sa/'), list[0]);
  assert.deepEqual([call.funder, call.from, call.to, call.applyUrl, call.text], ['مؤسسة المثال الأهلية', '2026-12-27', '2026-12-31', 'https://portal.example.sa/', 'تفاصيل المنحة']);
});

test('marsad: the application period, not the data update before it; a cut region list is not trusted', () => {
  const base = { id: 'site-1', date: '2026-11-01', category: 'فتح باب المنح', funder: 'مؤسسة المثال' };
  const read = text => hubs.parseMarsad(mar([{ ...base, text }]))[0];
  const one = read('المثال — المثال تعلن فترة المنح. الفترة: تحديث البيانات 1–10 نوفمبر 2026؛ استقبال 11–19 نوفمبر 2026. المسارات: الصحة. الفئات: . المناطق: جازان؛ نجران');
  assert.deepEqual([one.title, one.from, one.to, one.region], ['المثال تعلن فترة المنح', '2026-11-11', '2026-11-19', 'جازان؛ نجران']);
  assert.equal(read(`${'المثال — منح. الفترة: 1 نوفمبر 2026. المسارات: '.padEnd(280, 'س')}. المناطق: جازان؛ الحدود ال`).region, '');
  assert.equal(read('المثال — منح. الفترة: نوفمبر 2026. المسارات: .').to, '');
  assert.deepEqual(hubs.parseMarsad('<div data-page="{broken"></div>'), []);
});

test('circulars: awards and support only, with the date and link written in the PDF', () => {
  const list = hubs.parseCirculars(cir('a', 'تعميم جائزة المثال للتميز', '19/11/2026') + cir('b', 'تعميم تجديد الترخيص', '19/11/2026') + cir('c', 'تعميم الحملات الإعلامية لجمع التبرعات', '19/11/2026'));
  assert.deepEqual(list.map(i => i.call), [true, false, false]);
  const read = text => hubs.circularDetail(text, list[0]);
  const one = read('إعالن في 01/11/2026م (https://prize.example.edu.sa/nomination،)علمًا بأن املوعد النهائيللترشيحهو يوم األحد25/07/1448هـ، املوافق03/01/2027م، شاكرين');
  assert.deepEqual([one.to, one.applyUrl, one.publishedOn], ['2027-01-03', 'https://prize.example.edu.sa/nomination', '2026-11-19']);
  assert.equal(read('صدر في 01/11/2026م. آخر موعد 25/07/1448هـ').to, '');
});

const card = (id, sourceId, extra) => ({ id, sourceId, title: 'مؤسسة المثال الجديد تعلن بدء استقبال طلبات المنح للفترة الأولى', sourceName: 'مؤسسة المثال الجديد', windowStatus: 'يحتاج تحقق', opportunityUrl: `https://${sourceId}.sa/${id}`, firstSeen: '2027-01-01', ...extra });
const merge = (items, tracked = []) => hubs.mergeRounds(items, { tracked: new Set(tracked), today: '2027-01-01' });
test('merge: one card per round, the nearest date still ahead, and a note when the pages disagree', () => {
  const a = card('a', 'grant-announcements', { deadline: '2027-01-07', title: 'المثال تعلن المنح · تغلق 2027-01-07' }), b = card('b', 'hub-roznamah', { deadline: '2027-01-04', firstSeen: '2027-01-02', applicationUrl: 'https://g.example.sa/' });
  const [one, ...rest] = merge([b, a]);
  assert.equal(rest.length, 0);
  assert.deepEqual([one.id, one.deadline, one.applicationUrl, one.listings.length], ['a', '2027-01-04', 'https://g.example.sa/', 2]);
  assert.match(one.title, /تغلق 2027-01-04$/); assert.match(one.sourceConflict, /2027-01-04، 2027-01-07/);
  const passed = merge([a, { ...b, deadline: '2026-12-31', windowStatus: 'مغلق' }])[0];
  assert.deepEqual([passed.deadline, passed.windowStatus], ['2027-01-07', 'يحتاج تحقق'], 'a date that passed on one page does not close the round');
  const own = merge([a, b, card('c', 'donor-5', { deadline: '2027-01-09' })])[0];
  assert.deepEqual([own.id, own.deadline, own.confirmedByFunder], ['a', '2027-01-09', true]);
  assert.equal(merge([a, { ...b, deadline: '2027-01-07' }])[0].sourceConflict, null);
});
test('merge: different rounds, programmes, funders and cards the team works on stay apart', () => {
  const a = card('a', 'grant-announcements', { deadline: '2027-01-07' });
  const apart = (x, y = a, tracked) => assert.equal(merge([y, x], tracked).length, 2);
  apart(card('b', 'hub-roznamah', { deadline: '2027-02-07' }));
  apart(card('b', 'grant-announcements', { deadline: '2027-01-07' }));
  apart(card('b', 'hub-roznamah', { deadline: '2027-01-07', sourceName: 'وقف آخر تمامًا' }));
  apart(card('b', 'hub-roznamah', { deadline: '2027-01-05', title: 'مؤسسة المثال الجديد: برنامج سقيا الماء' }));
  apart(card('b', 'hub-roznamah', { deadline: '2027-01-07', title: 'منحة سقيا الماء' }), card('a', 'hub-jazeel', { deadline: '2027-01-07', title: 'منحة علاج المرضى' }));
  apart(card('b', 'hub-roznamah', { deadline: '2027-01-07' }), a, ['a', 'b']);
  assert.equal(merge([a, card('b', 'hub-roznamah', { deadline: '2027-01-07' })], ['b'])[0].id, 'b', 'the card the team works on stays');
  const portal = url => card('x' + url.length, url.length % 2 ? 'hub-roznamah' : 'hub-marsad', { applicationUrl: url });
  assert.equal(hubs.sameRound({ ...portal('https://ngo.jazeel.net.sa/#/a'), sourceName: 'جهة أولى', deadline: '2027-01-07' }, { ...card('z', 'donor-1', { applicationUrl: 'https://ngo.jazeel.net.sa/#/b', deadline: '2027-01-07' }) }), false, 'a shared portal is not one funder');
});

test('scan: the four pages end as one list, a repeated round opens one task, and a closed call closes', async () => {
  const end = plus(5), start = plus(-1); let open = true;
  const round = 'تعلن مؤسسة الغيث الجديد عن بدء استقبال طلبات المنح';
  const pages = {
    'https://rznamnukhba.org/scholarships': () => roz('a', round, 'حالية'), 'https://rznamnukhba.org/scholarships/a': () => rozPage(round, dmy(start), dmy(end), 'https://portal.example.sa/'),
    'https://jazeel.net.sa/grants': () => jaz('A1', 'ديم المثال', 'سداد فواتير علاج', open ? 'مفتوحة' : 'مغلقة'), 'https://jazeel.net.sa/grants/A1?internal=true': () => jazPage,
    'https://marsad.almonasib.sa/': () => mar([{ id: 'site-7', date: start, category: 'فتح باب المنح', funder: 'مؤسسة الغيث الجديد', text: `الغيث — الغيث الجديد تعلن استقبال طلبات المنح. الفترة: ${start.replace(/-/g, '/')} إلى ${end.replace(/-/g, '/')}. المسارات: الصحة. الفئات: . المناطق:` }]),
    'https://ncnp.gov.sa/ar/circulars': () => '<html>تصميم جديد</html>',
  };
  const original = globalThis.fetch, told = [];
  globalThis.fetch = async url => { const u = String(url), body = u.endsWith('/robots.txt') ? 'User-agent: *\nAllow: /' : pages[u]?.(); return { status: body ? 200 : 404, ok: Boolean(body), url: u, text: async () => body || '', headers: { get: k => k === 'content-type' ? 'text/html' : null } }; };
  monitor.setNewOpportunityHandler(o => told.push(o.title));
  const ids = hubs.HUBS.map(h => h.id);
  try {
    await monitor.runMonitor(ids);
    const list = await monitor.getOpportunities(), health = list.find(o => o.sourceId === 'hub-jazeel'), joined = list.find(o => o.sourceId !== 'hub-jazeel');
    assert.equal(list.length, 2); assert.equal(told.length, 2);
    assert.deepEqual([health.windowStatus, health.fitPriority, health.amount, health.deadline, health.regionFit.out], ['مفتوح', 1, '47,500 ريال', null, false]);
    assert.deepEqual([joined.deadline, joined.applicationUrl, joined.listings.length, joined.sourceConflict], [end, 'https://portal.example.sa/', 2, null]);
    const states = (await monitor._test.readState()).sources;
    assert.match(states['hub-circulars'].lastError, /تصميمها/, 'a page that shows no cards is a failure, not an empty result');
    open = false; await monitor.runMonitor(ids);
    assert.equal((await monitor.getOpportunities()).find(o => o.sourceId === 'hub-jazeel').windowStatus, 'مغلق');
    assert.equal(told.length, 2);
  } finally { globalThis.fetch = original; monitor.setNewOpportunityHandler(null); }
});
