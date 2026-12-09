'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { documentKit, classify } = require('../lib/document-kit');

test('classify groups the same document written in different words', () => {
  assert.equal(classify('صورة من البطاقة أو الشهادة البنكية (الآيبان)').kind, 'bank');
  assert.equal(classify('كرت الحساب البنكي للجهة').kind, 'bank');
  assert.equal(classify('ترخيص جمع التبرعات').kind, 'donation-permit');
  assert.equal(classify('الترخيص الرسمي للجهة').kind, 'license');
  assert.equal(classify('صورة من آخر تقرير للمحاسب القانوني').kind, 'financials');
  assert.equal(classify('قرار تكليف أعضاء مجلس الإدارة ساري').kind, 'board');
});

test('items that are not documents to gather are kept apart', () => {
  assert.equal(classify('تقرير ختامي مزود بالصور (بعد التنفيذ)').group, 'after');
  assert.equal(classify('للأفراد: تقارير طبية حديثة وهوية سارية').group, 'individual');
  assert.equal(classify('مستندات أخرى داعمة (اختياري، حتى 5)').group, 'optional');
  assert.equal(classify('مرفقات العضوية (غير مفصلة)').group, 'unstated');
});

test('readiness comes only from the register, and expired documents do not count', () => {
  const funders = [
    { donorId: 1, name: 'أ', standing: 'apply', requiredDocuments: ['ترخيص سارٍ', 'شهادة الآيبان'] },
    { donorId: 2, name: 'ب', standing: 'closed', requiredDocuments: ['ترخيص سارٍ'] },
  ];
  const now = new Date('2026-12-09T09:00:00Z');
  const none = documentKit({ funders, documents: [], now });
  assert.equal(none.summary.ready, 0);
  assert.deepEqual(none.kinds.map(k => [k.id, k.count, k.applyCount]), [['license', 2, 1], ['bank', 1, 1]]);
  const docs = [{ id: 'd1', category: 'ترخيص الجمعية', status: 'جاهز', url: 'https://example.org/l.pdf', expiresAt: '2027-06-01' }];
  const some = documentKit({ funders, documents: docs, now });
  assert.equal(some.summary.ready, 1);
  assert.equal(some.summary.completeNow, 1);
  assert.deepEqual(some.funders.find(f => f.id === 1).missing, ['bank']);
  const expired = documentKit({ funders, documents: [{ ...docs[0], expiresAt: '2026-01-01' }], now });
  assert.equal(expired.kinds[0].register.state, 'expired');
  assert.equal(expired.summary.ready, 0);
});
