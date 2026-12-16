// Records the walkthrough on the local training copy.
// node record.cjs <cookie-value> <outDir> [dry]
// Real run: each step lasts as long as its narration (audio/<id>.wav); frames are captured from the page with CDP
// screencast at high quality, with wall-clock timestamps, and timeline.json says when each narration starts.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const steps = require('./steps-guide.cjs');

const [cookie, out, mode] = process.argv.slice(2);
const DRY = mode === 'dry';
const BASE = 'http://localhost:4517/';
const LOGIN = 'http://127.0.0.1:4518/login.html';
const W = 1536, H = 864, SCALE = 1.25;
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
if (DRY) fs.mkdirSync(path.join(out, 'dry'), { recursive: true });

const dur = id => {
  if (DRY) return 1.0;
  const f = path.join(process.env.AUDIO_DIR || path.join(__dirname, 'audio'), `${id}.wav`); if (!fs.existsSync(f)) return 4.0;
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = d => d.toISOString().slice(0, 10);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  await ctx.addCookies([{ name: 'qalbi_session', value: cookie, url: BASE }]);
  await ctx.addInitScript({ path: path.join(__dirname, '..', 'overlay.js') });
  const p = await ctx.newPage();
  // A demo licence file for the upload step, made here; it says it is a training sample.
  const demoPdf = path.join(out, 'ترخيص-تجريبي.pdf');
  { const q = await ctx.newPage(); await q.setContent('<html dir="rtl"><body style="font-family:sans-serif;padding:60px"><h1>نموذج تجريبي للتدريب</h1><p>هذا الملف ليس ترخيصًا حقيقيًا.</p></body></html>'); await q.pdf({ path: demoPdf }); await q.close(); }

  const frames = [];
  const cdp = await ctx.newCDPSession(p);
  cdp.on('Page.screencastFrame', async f => {
    const name = `f${String(frames.length).padStart(6, '0')}.jpg`;
    fs.writeFileSync(path.join(out, 'frames', name), Buffer.from(f.data, 'base64'));
    frames.push({ name, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const startCast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W * SCALE, maxHeight: H * SCALE, everyNthFrame: 1 });

  const h = {
    p, demoPdf, today: iso(new Date()), inDays: n => iso(new Date(Date.now() + n * 864e5)),
    async goto(u) { await p.evaluate(() => window.__wt?.hl(null)).catch(() => {}); await p.goto(u === 'LOGIN' ? LOGIN : BASE + u); await p.waitForLoadState('networkidle').catch(() => {}); await sleep(700); },
    async wait(ms) { await sleep(DRY ? Math.min(ms, 200) : ms); },
    async scrollTo(loc) { await p.evaluate(() => window.__wt?.hl(null)); await loc.first().evaluate(e => e.scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(900); },
    async scrollBy(y) { await p.evaluate(() => window.__wt?.hl(null)); await p.evaluate(y => window.scrollBy({ top: y, behavior: 'smooth' }), y); await sleep(900); },
    async scrollTop() { await p.evaluate(() => window.__wt?.hl(null)); await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await sleep(900); },
    async move(x, y) { await p.mouse.move(x, y, { steps: 28 }); },
    async point(loc) {
      const el = loc.first();
      await el.waitFor({ state: 'visible', timeout: 8000 });
      const box0 = await el.boundingBox();
      if (!box0 || box0.y < 0 || box0.y + Math.min(box0.height, 200) > H) { await el.evaluate(e => e.scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(800); }
      const b = await el.boundingBox();
      const r = { x: Math.max(4, b.x), y: Math.max(4, b.y), width: Math.min(b.width, W - 8 - Math.max(4, b.x)), height: Math.min(b.height, H - 8 - Math.max(4, b.y)) };
      await p.evaluate(r => window.__wt?.hl(r), r);
      await this.move(r.x + Math.min(r.width / 2, 260), r.y + Math.min(r.height / 2, 120));
      await sleep(350);
    },
    async click(loc) { await this.point(loc); await sleep(250); await p.evaluate(() => window.__wt?.hl(null)); await loc.first().click(); await sleep(600); },
    async type(loc, text) { await this.click(loc); await loc.first().pressSequentially(text, { delay: DRY ? 0 : 28 }); },
    async select(loc, label) { await this.point(loc); await loc.first().selectOption({ label }); await sleep(500); },
    async date(loc, value) { await this.point(loc); await loc.first().fill(value); await sleep(300); },
    async upload(loc) { await loc.first().setInputFiles({ name: 'ترخيص-الجمعية-نموذج-تجريبي.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(demoPdf) }); },
  };

  // Setup, not recorded: three training requests at different stages, so the pipeline has something to show.
  if (!process.env.NO_SETUP) {
    const ids = await (async () => { await h.goto('organizations.html'); return p.locator('main article a[href*="organization.html?id="]').evaluateAll(a => [...new Set(a.map(x => new URL(x.href).searchParams.get('id')))].slice(0, 6)); })();
    const plan = [['187', 'تم التقديم', 'DEMO-101'], [ids.find(i => i !== '187'), 'قيد التجهيز', 'DEMO-102'], [ids.filter(i => i !== '187')[1], 'قيد المراجعة', 'DEMO-101']];
    for (const [id, stage, cs] of plan) {
      await h.goto(`organization.html?id=${id}`);
      const s = p.getByText('حالة الطلب', { exact: true }).first().locator('xpath=ancestor::section[1]');
      await s.locator('select').first().selectOption({ label: stage });
      await s.locator('select').nth(1).selectOption({ index: [...(await s.locator('select').nth(1).locator('option').allInnerTexts())].findIndex(t => t.includes(cs)) });
      await s.getByPlaceholder('اسم المسؤول').fill('منسق التمويل').catch(() => {});
      if (stage !== 'قيد التجهيز') { await s.locator('input[type=date]').first().fill(iso(new Date(Date.now() - 6 * 864e5))).catch(() => {}); await s.locator('input[name=reference]').fill('TR-2026-' + id).catch(() => {}); }
      await s.getByRole('button', { name: 'حفظ حالة الطلب' }).click(); await sleep(900);
      console.log('setup', id, stage);
    }
  }
  await h.goto('index.html');
  await p.mouse.move(W / 2, H / 2);
  await startCast();
  const timeline = [];
  for (const s of steps) {
    const d = dur(s.id);
    if (s.start) await h.goto(s.start);
    await p.evaluate(() => window.__wt?.hl(null)).catch(() => {});
    if (s.card) await p.evaluate(c => window.__wt?.card(...c), s.card); else await p.evaluate(() => window.__wt?.card());
    await p.evaluate(([c, k]) => window.__wt?.cap(c, k), [s.cap || '', s.kicker || '']);
    await sleep(s.card ? 700 : 150);
    const t0 = Date.now() / 1000;
    timeline.push({ id: s.id, t: t0, d, chapter: s.card ? s.card[1] : null });
    const started = Date.now();
    try { if (s.act) await s.act(h); } catch (e) { console.error(`step ${s.id} failed: ${e.message.split('\n')[0]}`); if (DRY) await p.screenshot({ path: path.join(out, 'dry', `${s.id}-ERR.png`) }); }
    if (false) {
      const u = new URL(p.url()); const id = u.searchParams.get('funder');
      h.funderUrl = `organization.html?id=${id}`;
      h.funderName = (await p.locator('main').getByText(/^إلى /).first().innerText().catch(() => '')).replace(/^إلى\s+/, '').split(' · ')[0].trim();
      console.log('funder', id, h.funderName);
    }
    const left = d * 1000 + 450 - (Date.now() - started);
    if (left > 0) await sleep(left);
    if (DRY) await p.screenshot({ path: path.join(out, 'dry', `${s.id}.png`) });
    if (s.card) { await p.evaluate(() => window.__wt?.card()); await sleep(650); }
  }
  await sleep(1200);
  await cdp.send('Page.stopScreencast');
  fs.writeFileSync(path.join(out, 'timeline.json'), JSON.stringify({ frames, timeline, end: Date.now() / 1000 }, null, 1));
  await browser.close();
  console.log('frames', frames.length, 'steps', timeline.length);
})().catch(e => { console.error(e); process.exit(1); });
