// Item 4 acceptance: a local radar and a local Qalbi on a throwaway database, one invented case, invented funders.
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const RADAR = '/home/user/qalbi-funding-radar', QALBI = '/tmp/claude-0/s/120573216469/scratchpad/wt-main';
const OUT = path.join(RADAR, 'docs/evidence/item4'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = crypto.randomBytes(32).toString('base64url'), ADMIN_PW = crypto.randomBytes(12).toString('base64url');
const QP = 4610, RP = 4620, Q = `http://127.0.0.1:${QP}`, R = `http://127.0.0.1:${RP}`;
const DB = 'postgresql://postgres@127.0.0.1:55432/qalbi_item4';
const log = []; const say = (...a) => { const l = a.join(' '); log.push(l); console.log(l); };
const clean = { ...process.env }; for (const k of ['PGHOST', 'PGPORT', 'PGPASSWORD', 'PGUSER', 'PGDATABASE', 'DATABASE_URL']) delete clean[k];
const psql = sql => execFileSync('psql', [DB, '-Atc', sql], { env: clean }).toString().trim();
const procs = [];
function start(cwd, cmd, env) { const p = spawn('node', [cmd], { cwd, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.lines = []; p.stdout.on('data', d => p.lines.push(...String(d).split('\n').filter(Boolean))); p.stderr.on('data', d => p.lines.push(...String(d).split('\n').filter(Boolean))); procs.push(p); return p; }
const wait = async url => { for (let i = 0; i < 60; i++) { try { await fetch(url); return; } catch { await new Promise(r => setTimeout(r, 500)); } } throw new Error('not up ' + url); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let cookie = '';
async function call(method, url, body) { const r = await fetch(R + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; }
const check = (ok, what) => { say(`${ok ? 'نجح' : 'فشل'} · ${what}`); if (!ok) process.exitCode = 1; };

(async () => {
  try {
    psql('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    const qalbi = start(QALBI, 'src/server.js', { DATABASE_URL: DB, PORT: String(QP), NODE_ENV: 'development', BASE_URL: Q, SESSION_SECRET: crypto.randomBytes(24).toString('hex'), ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD: ADMIN_PW, QALBI_RADAR_SECRET: SECRET, RADAR_URL: R });
    await wait(Q + '/');
    psql(`INSERT INTO cases(code,title,summary,goal_halalas,published,stage,deadline,category,group_label) VALUES('T-401','حالة تجريبية لاختبار البند ٤','بيانات وهمية للاختبار',4000000,true,'raising','2027-01-31','surgery','adult')`);
    say('قلبي المحلية تعمل، وأُضيفت حالة تجريبية T-401 هدفها 40,000 ريال (بيانات وهمية).');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-item4-'));
    const radar = start(RADAR, 'server.js', { DATA_DIR: dataDir, DATABASE_URL: '', PORT: String(RP), ADMIN_PASSWORD: crypto.randomBytes(12).toString('base64url'), MONITOR_DISABLED: '1', SEED_DISABLED: '1', QALBI_RADAR_SECRET: SECRET, QALBI_URL: Q });
    await wait(R + '/healthz');
    const link = require(path.join(RADAR, 'lib/qalbi-link'));
    const tok = link.signSsoToken({ sub: 'staff-test', name: 'موظف تجريبي', role: 'admin', exp: Math.floor(Date.now() / 1000) + 60, nonce: crypto.randomBytes(16).toString('base64url') }, SECRET);
    const sso = await fetch(`${R}/sso?t=${tok}`, { redirect: 'manual' });
    cookie = sso.headers.get('set-cookie').split(';')[0];
    say('المرصد المحلي يعمل، ودخل موظف تجريبي عبر الدخول الموحّد من قلبي.');

    await call('POST', '/api/qalbi/refresh');
    const need = (await call('GET', '/api/workspace')).body.needs.find(n => n.qalbi?.code === 'T-401');
    check(need && need.qalbi.remaining === 40000, `سُحبت الحالة T-401 من قلبي، المتبقي ${need?.qalbi?.remaining} ريال`);
    const A = (await call('POST', '/api/donors', { 'الجهة': 'مؤسسة تجريبية أ', 'رابط الموقع الرسمي': 'https://a.example/' })).body;
    const B = (await call('POST', '/api/donors', { 'الجهة': 'مؤسسة تجريبية ب', 'رابط الموقع الرسمي': 'https://b.example/' })).body;
    const put = (id, b) => call('PUT', `/api/applications/${id}`, { date: '2026-12-01', ...b });

    let r = await put(A.id, { status: 'تم التقديم', requestedAmount: '30000' });
    check(r.status === 400, `طلب بلا حالة مرتبطة يُرفض (${r.status}): ${r.body.error}`);
    r = await put(A.id, { status: 'تم التقديم', requestedAmount: '30000', needId: need.id });
    check(r.status === 200, `طلب الجهة أ مرتبط بـ T-401 بمبلغ 30,000 ريال يُحفظ (${r.status})`);
    r = await put(B.id, { status: 'تم التقديم', requestedAmount: '20000', needId: need.id });
    check(r.status === 400, `طلب الجهة ب بـ 20,000 يتجاوز المتبقي فيُرفض (${r.status}): ${r.body.error}`);
    r = await put(B.id, { status: 'تم التقديم', requestedAmount: '20000', needId: need.id, capOverride: { by: 'مدير تجريبي', reason: 'الجهة أ لا تموّل عادةً المبلغ كاملًا' } });
    check(r.status === 200 && r.body.capOverride?.by === 'مدير تجريبي', `مع قرار تجاوز باسم وسبب يُحفظ (${r.status})`);

    const accepted = { status: 'مقبول', requestedAmount: '30000', approvedAmount: '30000', receivedAmount: '30000', needId: need.id, reference: 'TEST-401' };
    r = await put(A.id, { ...accepted, receivedOn: '2026-12-10' });
    check(r.status === 400, `مبلغ مستلم بلا إثبات يُرفض (${r.status}): ${r.body.error}`);
    const proof = (await call('POST', '/api/documents', { category: 'مالية', displayName: 'إشعار تحويل تجريبي — الجهة أ', status: 'جاهز', url: 'https://drive.example/test-receipt' })).body;
    r = await put(A.id, { ...accepted, receivedOn: '2026-12-10', receiptDocumentId: proof.id });
    check(r.status === 200, `مبلغ مستلم 30,000 ريال بتاريخ وإثبات يُحفظ (${r.status})`);

    let row = null;
    for (let i = 0; i < 20 && !row; i++) { await sleep(500); row = psql(`SELECT g.status||'|'||g.amount_halalas||'|'||g.funder_name||'|'||c.code FROM radar_grants g JOIN cases c ON c.id=g.case_id WHERE g.radar_id='r-donor-${A.id}'`); }
    check(row === `pending|3000000|مؤسسة تجريبية أ|T-401`, `وصلت المنحة إلى قلبي بانتظار الاعتماد: ${row}`);
    const note = psql(`SELECT note FROM radar_grants WHERE radar_id='r-donor-${A.id}'`);
    check(!/مريض|تشخيص/.test(note), `ملاحظة المنحة في قلبي بلا بيانات مريض: «${note}»`);

    let f = (await call('GET', '/api/case-funding')).body, c = f.cases.find(x => x.needId === String(need.id));
    check(c.remaining === 10000 && c.receivedHere === 30000, `المتبقي في المرصد انخفض إلى ${c.remaining} ريال (المستلم غير المعتمد بعد ${c.receivedHere})`);
    check(f.alerts.length === 1 && f.alerts[0].key === `donor-${B.id}`, `تنبيه على الطلب المفتوح الآخر: ${f.alerts[0]?.text}`);

    fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify({ needId: need.id, A: A.id, B: B.id, cookie: cookie.split('=')[0] }, null, 1));
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'ar' });
    await ctx.route(u => !/^http:\/\/127\.0\.0\.1/.test(u.href), route => route.abort());
    await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: R }]);
    const page = await ctx.newPage();
    await page.goto(R + '/applications.html'); await page.waitForSelector('.case-funding-alerts', { timeout: 15000 });
    await page.screenshot({ path: path.join(OUT, '1-alert-and-case-line.png'), fullPage: false });
    await page.locator(`#donor-${A.id} details.application-update > summary`).click();
    await page.locator(`#donor-${A.id}`).scrollIntoViewIfNeeded();
    await page.locator(`#donor-${A.id}`).screenshot({ path: path.join(OUT, '2-receipt-fields.png') });

    // Qalbi admin approves the grant through its own page.
    const qp = await ctx.newPage();
    await qp.goto(Q + '/admin/login'); await qp.fill('#email', 'admin@example.test'); await qp.fill('#pw', ADMIN_PW);
    await Promise.all([qp.waitForNavigation({ waitUntil: 'domcontentloaded' }), qp.click('form[action="/admin/login"] button')]);
    await qp.goto(Q + '/admin/radar-grants');
    await qp.screenshot({ path: path.join(OUT, '3-qalbi-pending-grant.png'), fullPage: true });
    await Promise.all([qp.waitForNavigation({ waitUntil: 'domcontentloaded' }), qp.click(`form[action="/admin/radar-grants/r-donor-${A.id}"]:not(.grant-reject) button[name=decision][value=approve]`)]);
    check(psql(`SELECT status FROM radar_grants WHERE radar_id='r-donor-${A.id}'`) === 'approved', 'اعتمد مدير قلبي التجريبي المنحة من لوحة قلبي');

    await call('POST', '/api/qalbi/refresh');
    f = (await call('GET', '/api/case-funding')).body; c = f.cases.find(x => x.needId === String(need.id));
    check(c.base === 10000 && c.receivedHere === 0 && c.remaining === 10000, `بعد الاعتماد: متبقي قلبي ${c.base} ريال، ولا يُحسب المبلغ مرتين (${c.receivedHere})`);
    r = await put(A.id, { ...accepted, receivedOn: '2026-12-11', receiptDocumentId: proof.id });
    check(r.status === 409, `تعديل الاستلام بعد اعتماد قلبي يُرفض (${r.status}): ${r.body.error}`);
    await page.reload(); await page.waitForSelector('.application-list');
    await page.locator(`#donor-${A.id}`).screenshot({ path: path.join(OUT, '4-after-approval.png') });
    await browser.close();

    const all = [...qalbi.lines, ...radar.lines].join('\n');
    check(!all.includes(SECRET) && !all.includes(ADMIN_PW) && !all.includes(tok), 'سجلات الخادمين لا تحوي السر المشترك ولا كلمة المرور ولا رمز الدخول');
    fs.writeFileSync(path.join(OUT, 'server-log-lines.txt'), [...radar.lines.filter(l => /qalbi|case|application/i.test(l)).slice(-40), '---', ...qalbi.lines.filter(l => /radar/i.test(l)).slice(-40)].join('\n') + '\n');
  } catch (e) { say('خطأ: ' + e.message); process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(OUT, 'acceptance-log.txt'), `اختبار قبول البند ٤ — ربط الطلب بالحالة ومنع التمويل المزدوج\nنسخة محلية من المرصد ونسخة محلية من قلبي على قاعدة مؤقتة، حالة وجهات وهمية، ${new Date().toISOString().slice(0, 10)}\n\n${log.join('\n')}\n`);
    for (const p of procs) p.kill();
    setTimeout(() => process.exit(), 500);
  }
})();
