// Hijri dates: the pairs below were published by the sources themselves, in both calendars.
const test=require('node:test'),assert=require('node:assert/strict');
const {toGregorian,convertHijri}=require('../lib/hijri');

test('conversion agrees with dates published in both calendars',()=>{
  assert.equal(toGregorian(1448,7,25),'2027-01-03'); // a circular of the National Center
  assert.equal(toGregorian(1448,6,1),'2026-11-11');  // Al Rajhi foundation, 2027 grants
  assert.equal(toGregorian(1448,6,9),'2026-11-19');
  assert.equal(toGregorian(1448,5,30),'2026-11-10');
});
test('a day that does not exist is not made into one',()=>{
  const last=[1,2,3,4,5,6,7,8,9,10,11,12].map(month=>toGregorian(1448,month,30));
  assert.ok(last.includes(''));assert.ok(last.some(Boolean));
  assert.equal(toGregorian(1448,13,1),'');assert.equal(toGregorian(1448,1,31),'');
});
test('the ways a Hijri date is written',()=>{
  for(const text of ['٢٥/٠٧/١٤٤٨هـ','1448-07-25','25 رجب 1448','25 من شهر رجب عام 1448هـ','25 رجب، 1448 هجرية'])assert.deepEqual([...convertHijri(text).from.keys()],['2027-01-03'],text);
  for(const text of ['منح 1448هـ','25 رجب','0514481448'])assert.equal(convertHijri(text).from.size,0,text);
  for(const text of ['25/07/1448هـ الموافق03/01/2027م','3 يناير 2027م (25 رجب 1448هـ)','25/7/1448هـ، الموافق يوم الأحد 3 يناير 2027'])assert.equal(convertHijri(text).from.size,0,text);
});
