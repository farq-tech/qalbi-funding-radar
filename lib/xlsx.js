'use strict';
// A small, dependency-free reader for .xlsx workbooks: enough to read cell text from one sheet.
// It reads the zip central directory, inflates only the entries it needs (node:zlib inflateRaw),
// and parses workbook.xml, its relationships, sharedStrings.xml and the sheet XML.
// Values are returned as the text stored in the cell (no formulas evaluated, no date conversion).
const zlib = require('node:zlib');

const MAX_ENTRY_BYTES = 40 * 1024 * 1024;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024;

function fail(message) { return Object.assign(new Error(message), { status: 400, code: 'XLSX_INVALID' }); }

/** Lists the zip entries (name → {method, compressedSize, size, offset}) from the central directory. */
function zipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw fail('الملف ليس ملف Excel (xlsx) صالحًا.');
  // End of central directory: signature 0x06054b50, searched backwards (a comment may follow it).
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw fail('الملف ليس ملف Excel (xlsx) صالحًا.');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw fail('فهرس ملف Excel تالف.');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name, { method, compressedSize, size, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readEntry(buffer, entry) {
  const at = entry.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== 0x04034b50) throw fail('محتوى ملف Excel تالف.');
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.size > MAX_ENTRY_BYTES) throw fail('ملف Excel أكبر من المسموح.');
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    try { return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }); }
    catch { throw fail('تعذر فك ضغط ملف Excel.'); }
  }
  throw fail('طريقة ضغط غير مدعومة في ملف Excel.');
}

function decodeXml(value) {
  return String(value).replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const cp = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()];
  });
}
function attr(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return match ? decodeXml(match[1] ?? match[2]) : '';
}
/** Text of a shared/inline string: all <t> runs, without phonetic (<rPh>) runs. */
function runText(xml) {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const match of clean.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) out += decodeXml(match[1] || '');
  return out;
}
function columnIndex(ref) {
  const letters = String(ref || '').match(/^[A-Z]+/i)?.[0].toUpperCase() || '';
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

/**
 * Opens a workbook. Returns { sheetNames, rows(name) } where rows(name) gives an array of
 * row arrays (strings; '' for empty cells), indexed from row 1 at position 0.
 */
function readWorkbook(buffer) {
  const entries = zipEntries(buffer);
  let total = 0;
  const text = name => {
    const entry = entries.get(name);
    if (!entry) return null;
    total += entry.size;
    if (total > MAX_TOTAL_BYTES) throw fail('ملف Excel أكبر من المسموح.');
    return readEntry(buffer, entry).toString('utf8');
  };
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw fail('الملف لا يحتوي على مصنف Excel.');
  const rels = text('xl/_rels/workbook.xml.rels') || '';
  const targets = new Map();
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) targets.set(attr(match[0], 'Id'), attr(match[0], 'Target'));
  const sheets = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const target = targets.get(attr(match[0], 'r:id')) || '';
    const file = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    sheets.push({ name: attr(match[0], 'name'), file });
  }
  let shared = null;
  const sharedStrings = () => {
    if (shared) return shared;
    const xml = text('xl/sharedStrings.xml') || '';
    shared = [...xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(match => runText(match[1] || ''));
    return shared;
  };
  function rows(name) {
    const sheet = sheets.find(item => item.name === name);
    if (!sheet) return null;
    const xml = text(sheet.file);
    if (xml === null) throw fail(`ورقة «${name}» غير موجودة في الملف.`);
    const out = [];
    for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
      const rowNumber = Number(attr(`<row${rowMatch[1] ?? rowMatch[3]}>`, 'r')) || out.length + 1;
      const row = [];
      for (const cell of (rowMatch[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const tag = `<c${cell[1]}>`, body = cell[2] || '';
        const type = attr(tag, 't'), ref = attr(tag, 'r');
        const index = ref ? columnIndex(ref) : row.length;
        let value = '';
        if (type === 'inlineStr') value = runText(body.match(/<is>([\s\S]*?)<\/is>/)?.[1] || '');
        else {
          const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          if (raw !== undefined) value = type === 's' ? (sharedStrings()[Number(raw)] ?? '') : decodeXml(raw);
        }
        while (row.length < index) row.push('');
        row[index] = value;
      }
      while (out.length < rowNumber - 1) out.push([]);
      out[rowNumber - 1] = row;
    }
    return out;
  }
  return { sheetNames: sheets.map(item => item.name), rows };
}

module.exports = { readWorkbook, zipEntries, columnIndex, decodeXml };
