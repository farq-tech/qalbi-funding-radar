'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plainError } = require('../lib/plain-error');

test('simplifier: technical errors become a plain sentence with what to do', () => {
  assert.equal(plainError('HTTP 403'), 'الموقع يرفض الفحص الآلي؛ افتحه يدويًا');
  assert.equal(plainError('fetch failed (ENOTFOUND)'), 'عنوان الموقع غير موجود أو تغيّر؛ تحقق من الرابط');
  assert.equal(plainError('The operation was aborted due to timeout'), 'الموقع لم يستجب في الوقت المحدد؛ يُعاد الفحص تلقائيًا');
  assert.equal(plainError('HTTP 503'), 'موقع الجهة متعطل الآن؛ يُعاد الفحص تلقائيًا');
  assert.equal(plainError('blocked-by-robots'), 'الموقع لا يسمح بالفحص الآلي؛ افتحه يدويًا');
  assert.equal(plainError('الصفحة تتطلب تسجيل دخول'), 'الصفحة تتطلب تسجيل دخول');
  assert.equal(plainError('weird internal thing'), 'تعذر فحص المصدر؛ يُعاد الفحص تلقائيًا');
  assert.equal(plainError(''), '');
});
