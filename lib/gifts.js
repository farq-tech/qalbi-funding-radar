'use strict';
// Restricted donations: what a donor said their money is for, and where it has gone.
//
// A gift has one restriction:
//   'عام'      unrestricted: the team may allocate it to any need.
//   'فئة'      restricted to a purpose (قسطرة، الأطفال، الرواتب والتشغيل…): allocated only to needs the team
//              confirms serve that purpose; the rest stays held for it.
//   'احتياج'   restricted to one need or project: all of it belongs to that need and cannot move.
// Only received gifts fund anything. A pledge is shown, never counted.

const crypto = require('node:crypto');
const { riyadhDate } = require('./core');

const RESTRICTIONS = ['عام', 'فئة', 'احتياج'];
const STATUSES = ['مستلم', 'متعهد به'];
// Purposes offered in the form; the team can type another one.
const PURPOSES = ['جراحة القلب', 'القسطرة', 'العيادة الاستشارية', 'الأطفال', 'كبار السن', 'الحالات الطارئة', 'كفالة الحالات', 'الرواتب والتشغيل'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = n => Math.round(n * 100) / 100;
const text = (v, max) => String(v ?? '').trim().slice(0, max);

function parseAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const ascii = String(value).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٬,\s]/g, '').replace('٫', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(ascii)) return NaN;
  return Number(ascii);
}

function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Validates a gift from the form. Returns { value } or { error } (Arabic, shown to the team). */
function normalizeGift(body, { needs = [], previous = null, now = new Date() } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const amount = parseAmount(b.amount ?? previous?.amount);
  if (amount === null || Number.isNaN(amount) || amount <= 0) return { error: 'أدخل مبلغ التبرع بالأرقام (أكبر من صفر، وبحد أقصى خانتين عشريتين).' };
  if (amount > 1e9) return { error: 'المبلغ أكبر من المعقول؛ راجع الرقم.' };
  const restriction = text(b.restriction ?? previous?.restriction ?? 'عام', 20);
  if (!RESTRICTIONS.includes(restriction)) return { error: 'اختر نوع القيد: عام، أو فئة، أو احتياج محدد.' };
  const status = text(b.status ?? previous?.status ?? 'مستلم', 20);
  if (!STATUSES.includes(status)) return { error: 'حالة التبرع إما «مستلم» أو «متعهد به».' };
  const receivedAt = text(b.receivedAt ?? previous?.receivedAt, 10);
  if (status === 'مستلم' && !validDate(receivedAt)) return { error: 'أدخل تاريخ استلام التبرع.' };
  if (receivedAt && !validDate(receivedAt)) return { error: 'تاريخ الاستلام غير صحيح.' };
  if (status === 'مستلم' && receivedAt > riyadhDate(now)) return { error: 'تاريخ الاستلام في المستقبل؛ سجّل التبرع «متعهد به» حتى يُستلم.' };
  const purpose = restriction === 'فئة' ? text(b.purpose ?? previous?.purpose, 100) : '';
  if (restriction === 'فئة' && !purpose) return { error: 'حدد الفئة التي اشترطها المتبرع، مثل القسطرة أو الأطفال.' };
  const needId = restriction === 'احتياج' ? text(b.needId ?? previous?.needId, 60) : '';
  if (restriction === 'احتياج' && !needs.some(n => String(n.id) === needId)) return { error: 'اختر الاحتياج أو المشروع الذي خصص له المتبرع تبرعه.' };
  // Allocations already recorded are the team's decisions: an edit never drops them silently.
  const previousAllocations = previous?.allocations || [];
  if (previous && previous.restriction !== restriction && previousAllocations.length) return { error: 'لا يمكن تغيير قيد تبرع خُصص منه شيء؛ ألغِ التخصيصات أولًا.' };
  if (previous && restriction === 'فئة' && previous.purpose !== purpose && previousAllocations.length) return { error: 'لا يمكن تغيير فئة تبرع خُصص منه شيء؛ ألغِ التخصيصات أولًا.' };
  if (status !== 'مستلم' && previousAllocations.length) return { error: 'خُصص من هذا التبرع مبلغ؛ لا يعود «متعهدًا به» قبل إلغاء التخصيصات.' };
  const allocations = restriction === 'احتياج' ? [] : previousAllocations;
  const allocated = round2(allocations.reduce((s, a) => s + a.amount, 0));
  if (allocated > amount) return { error: `خُصص من هذا التبرع ${allocated.toLocaleString('en-US')} ريال؛ لا يمكن أن يقل مبلغه عن ذلك. ألغِ تخصيصًا أولًا.` };
  const stamp = now.toISOString();
  return {
    value: {
      id: previous?.id || crypto.randomUUID(),
      donorName: text(b.donorName ?? previous?.donorName, 160),
      partnerId: text(b.partnerId ?? previous?.partnerId, 60),
      amount: round2(amount),
      status,
      receivedAt,
      reference: text(b.reference ?? previous?.reference, 160),
      restriction,
      purpose,
      needId,
      allocations,
      notes: text(b.notes ?? previous?.notes, 2000),
      createdAt: previous?.createdAt || stamp,
      updatedAt: stamp,
    },
  };
}

function allocatedOf(gift) {
  return gift.restriction === 'احتياج' ? (gift.status === 'مستلم' ? gift.amount : 0) : round2((gift.allocations || []).reduce((s, a) => s + a.amount, 0));
}

/** Allocates part of an unrestricted or purpose-restricted gift to a need. Returns { gift } or { error }. */
function allocate(gift, { needId, amount, purposeConfirmed }, needs) {
  if (gift.restriction === 'احتياج') return { error: 'هذا التبرع مخصص كاملًا لاحتياج محدد ولا ينقل.' };
  if (gift.status !== 'مستلم') return { error: 'لا يخصص تبرع متعهد به قبل استلامه.' };
  const need = needs.find(n => String(n.id) === String(needId));
  if (!need) return { error: 'الاحتياج غير موجود.' };
  const value = parseAmount(amount);
  if (value === null || Number.isNaN(value) || value <= 0) return { error: 'أدخل مبلغ التخصيص بالأرقام.' };
  const left = round2(gift.amount - allocatedOf(gift));
  if (round2(value) > left) return { error: `المتبقي غير المخصص من هذا التبرع ${left.toLocaleString('en-US')} ريال فقط.` };
  // The donor chose a purpose: the team must confirm this need serves it, so a restricted gift never drifts.
  if (gift.restriction === 'فئة' && !purposeConfirmed) return { error: `أكد أن «${need.name}» يخدم «${gift.purpose}» كما اشترط المتبرع.` };
  const entry = { id: crypto.randomUUID(), needId: String(need.id), amount: round2(value), at: new Date().toISOString() };
  return { gift: { ...gift, allocations: [...(gift.allocations || []), entry], updatedAt: entry.at } };
}

function unallocate(gift, allocationId) {
  const allocations = (gift.allocations || []).filter(a => a.id !== allocationId);
  if (allocations.length === (gift.allocations || []).length) return { error: 'التخصيص غير موجود.' };
  return { gift: { ...gift, allocations, updatedAt: new Date().toISOString() } };
}

/** Totals for the page and for each need. Pledges are reported apart and never counted as funding. */
function summarize(gifts = [], needs = []) {
  const byNeed = Object.fromEntries(needs.map(n => [String(n.id), { received: 0, sources: 0 }]));
  const purposes = {};
  const totals = { received: 0, pledged: 0, unrestricted: 0, unrestrictedLeft: 0, restrictedLeft: 0, allocated: 0 };
  for (const g of gifts) {
    if (g.status !== 'مستلم') { totals.pledged += g.amount; continue; }
    totals.received += g.amount;
    const used = allocatedOf(g);
    totals.allocated += used;
    if (g.restriction === 'احتياج') {
      if (byNeed[g.needId]) { byNeed[g.needId].received += g.amount; byNeed[g.needId].sources++; }
    } else {
      for (const a of g.allocations || []) if (byNeed[a.needId]) { byNeed[a.needId].received += a.amount; byNeed[a.needId].sources++; }
    }
    if (g.restriction === 'عام') { totals.unrestricted += g.amount; totals.unrestrictedLeft += g.amount - used; }
    if (g.restriction === 'فئة') {
      const p = purposes[g.purpose] ||= { purpose: g.purpose, received: 0, allocated: 0, left: 0, gifts: 0 };
      p.received += g.amount; p.allocated += used; p.left += g.amount - used; p.gifts++;
      totals.restrictedLeft += g.amount - used;
    }
  }
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  for (const v of Object.values(byNeed)) v.received = round2(v.received);
  for (const p of Object.values(purposes)) { p.received = round2(p.received); p.allocated = round2(p.allocated); p.left = round2(p.left); }
  return { totals, byNeed, purposes: Object.values(purposes).sort((a, b) => b.left - a.left) };
}

/** Gifts that point at a need; a need with restricted money cannot be deleted. */
function giftsForNeed(gifts = [], needId) {
  const id = String(needId);
  return gifts.filter(g => g.needId === id || (g.allocations || []).some(a => a.needId === id));
}

module.exports = { RESTRICTIONS, STATUSES, PURPOSES, parseAmount, normalizeGift, allocate, unallocate, allocatedOf, summarize, giftsForNeed };
