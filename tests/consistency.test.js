'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkConsistency } = require('../lib/consistency');
const { summarize } = require('../lib/gifts');
const focus = require('../lib/focus');

const need = (id, qalbi) => ({ id, name: `احتياج ${id}`, ...(qalbi ? { qalbi } : {}) });
const clean = () => ({
  needs: [need('n1'), need('n2', { code: 'Q-1', goal: 10000, raised: 4000, remaining: 6000, approvedGrants: 1500, pendingGrants: 0 })],
  gifts: [
    { id: 'g1', donorName: 'متبرع', amount: 3000, status: 'مستلم', receivedAt: '2026-11-01', restriction: 'عام', allocations: [{ id: 'a1', needId: 'n2', amount: 1500 }] },
    { id: 'g2', donorName: 'متبرع', amount: 800, status: 'متعهد به', receivedAt: '', restriction: 'عام', allocations: [] },
  ],
  applications: { 7: { status: 'مقبول', date: '2026-10-01', decisionDate: '2026-11-01', requestedAmount: 50000, approvedAmount: 40000, receivedAmount: 20000 } },
  opportunityApplications: {},
  manualOpportunities: [],
  qalbiGrants: { 'a-a1': { radar_id: 'a-a1', needId: 'n2', caseCode: 'Q-1', amount: 1500, remoteStatus: 'approved', want: null, sync: 'sent' } },
});

test('a workspace whose numbers agree has no issues', () => {
  const r = checkConsistency({ db: clean(), donors: [{ id: 7, 'الجهة': 'جهة مانحة' }] });
  assert.deepEqual(r.issues, []);
  assert.equal(r.errors, 0);
});

test('each broken rule is reported once, with where to fix it', () => {
  const db = clean();
  db.applications[7].receivedAmount = 45000;                 // received above approved
  db.applications[8] = { status: 'مرفوض', approvedAmount: 1000 }; // rejected with money
  db.applications[9] = { status: 'تم التقديم', date: '2026-10-05', decisionDate: '2026-10-01', receivedAmount: 10 }; // decision before submission + received while not accepted
  db.gifts[0].allocations.push({ id: 'a2', needId: 'gone', amount: 2000 }); // over-allocated and on a missing need
  db.needs[1].qalbi.remaining = 5000;                         // not goal − raised
  db.needs[1].qalbi.approvedGrants = 5000;                    // above raised, and not what the radar sent
  const r = checkConsistency({ db, donors: [{ id: 7, 'الجهة': 'جهة مانحة' }] });
  const t = r.issues.map(i => `${i.level}|${i.area}|${i.text}`);
  const count = re => t.filter(x => re.test(x)).length;
  assert.equal(count(/^error\|الطلبات\|جهة مانحة: المستلم 45,000 ريال أكبر من المعتمد 40,000 ريال/), 1, t.join('\n'));
  assert.equal(count(/«مرفوض» وعليه مبلغ/), 1);
  assert.equal(count(/تاريخ القرار 2026-10-01 قبل تاريخ التقديم 2026-10-05/), 1);
  assert.equal(count(/سُجّل مبلغ مستلم 10 ريال والطلب ليس «مقبول»/), 1);
  assert.equal(count(/^error\|التبرعات المقيدة\|متبرع: خُصص 3,500 ريال من تبرع مبلغه 3,000 ريال/), 1);
  assert.equal(count(/على احتياج لم يعد موجودًا/), 1);
  assert.equal(count(/^error\|حالات قلبي\|Q-1: المتبقي 5,000 ريال/), 1);
  assert.equal(count(/^error\|حالات قلبي\|Q-1: المنح المعتمدة 5,000 ريال أكبر من مجموع الحالة 4,000 ريال/), 1);
  assert.equal(count(/^warning\|الربط مع قلبي\|Q-1: قلبي تعرض منحًا معتمدة 5,000 ريال، والمعتمد من منح المرصد 1,500 ريال/), 1);
  assert.ok(r.issues.every(i => i.href.startsWith('/')));
  assert.equal(r.errors + r.warnings, r.issues.length);
});

test('a grant still waiting to be sent does not raise a cross-system difference', () => {
  const db = clean();
  db.needs[1].qalbi.approvedGrants = 0;
  db.qalbiGrants['a-a1'] = { ...db.qalbiGrants['a-a1'], remoteStatus: '', want: 'put', sync: 'queued' };
  assert.deepEqual(checkConsistency({ db }).issues, []);
});

test('displayed totals equal their parts: gifts summary and pipeline money line', () => {
  const db = clean();
  db.gifts.push({ id: 'g3', amount: 1200, status: 'مستلم', receivedAt: '2026-11-02', restriction: 'فئة', purpose: 'القسطرة', allocations: [{ id: 'a3', needId: 'n1', amount: 200 }] });
  const s = summarize(db.gifts, db.needs);
  const received = db.gifts.filter(g => g.status === 'مستلم').reduce((a, g) => a + g.amount, 0);
  assert.equal(s.totals.received, received);
  assert.equal(s.totals.pledged, 800);
  assert.equal(s.totals.allocated, 1500 + 200);
  assert.equal(s.totals.unrestrictedLeft + s.totals.restrictedLeft + s.totals.allocated, received, 'received = allocated + left (unrestricted + restricted)');
  assert.equal(Object.values(s.byNeed).reduce((a, v) => a + v.received, 0), s.totals.allocated, 'what the needs show adds up to what was allocated');
  const apps = focus.collectApplications({ donors: [{ id: 1, 'الجهة': 'أ' }, { id: 2, 'الجهة': 'ب' }, { id: 3, 'الجهة': 'ج' }], db: { applications: {
    1: { status: 'مقبول', date: '2026-10-01', requestedAmount: 100, approvedAmount: 80, receivedAmount: 50 },
    2: { status: 'تم التقديم', date: '2026-10-02', requestedAmount: 40 },
    3: { status: 'مرفوض', date: '2026-09-01', requestedAmount: 70 } } } });
  const p = focus.pipeline(apps);
  const sum = k => p.columns.flatMap(c => c.items).reduce((a, i) => a + (i[k] || 0), 0);
  assert.equal(p.columns.flatMap(c => c.items).length, apps.length, 'every application sits in one column');
  for (const k of ['requested', 'approved', 'received']) assert.equal(p.totals[k], sum(k), k);
  assert.deepEqual(p.totals, { requested: 210, approved: 80, received: 50 });
});

test('the answer bank starts from qalbi.sa\'s own wording, and never overwrites what the team wrote', () => {
  const { withProfileDefaults } = require('../lib/profile');
  const fresh = withProfileDefaults({ answers: [{ key: 'about', label: 'نبذة عن الجمعية', text: '', status: 'فارغ' }] });
  const about = fresh.answers.find(a => a.key === 'about');
  assert.match(about.text, /برقم \(1119\)/);
  assert.equal(about.status, 'مسودة');
  assert.match(fresh.answers.find(a => a.key === 'vision').text, /النموذج المتميز في توفير الخدمات المتقدمة لمرضى القلب/);
  const own = withProfileDefaults({ answers: [{ key: 'about', label: 'نبذة', text: 'نص الفريق', status: 'معتمد' }] });
  assert.equal(own.answers.find(a => a.key === 'about').text, 'نص الفريق');
});
