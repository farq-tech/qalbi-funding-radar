'use strict';
// Builds tiny .xlsx files for tests (no dependency): a zip with workbook, relationships, shared strings and sheets.
const zlib = require('node:zlib');

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function columnName(index) { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; }

function zip(files, { deflate = true } = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const packed = deflate ? zlib.deflateRawSync(data) : data;
    const nameBuffer = Buffer.from(name);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuffer.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuffer.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuffer, packed);
    centrals.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + packed.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

/**
 * sheets: { name: rows[][] } — strings go to sharedStrings (every third as an inline string), numbers stay numbers.
 */
function buildXlsx(sheets, options = {}) {
  const shared = [], index = new Map();
  const files = {};
  const names = Object.keys(sheets);
  names.forEach((name, n) => {
    let cellCount = 0;
    const rows = sheets[name].map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
      if (value === '' || value === null || value === undefined) return '';
      const ref = `${columnName(c)}${r + 1}`;
      if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`;
      if (cellCount++ % 3 === 2) return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
      if (!index.has(value)) { index.set(value, shared.length); shared.push(value); }
      return `<c r="${ref}" t="s"><v>${index.get(value)}</v></c>`;
    }).join('')}</row>`).join('');
    files[`xl/worksheets/sheet${n + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  });
  files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, n) => `<sheet name="${esc(name)}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join('')}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, n) => `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join('')}</Relationships>`;
  // Rich-text run and a phonetic run, as Excel writes them.
  files['xl/sharedStrings.xml'] = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}">${shared.map((value, i) => i === 0 ? `<si><r><t>${esc(value.slice(0, 1))}</t></r><r><rPr><b/></rPr><t>${esc(value.slice(1))}</t></r><rPh><t>X</t></rPh></si>` : `<si><t xml:space="preserve">${esc(value)}</t></si>`).join('')}</sst>`;
  return zip(files, options);
}

const HEADER = ['م', 'المدينة', 'المنطقة', 'اسم الجهة', 'النوع', 'تدعم الجمعيات؟', 'مجالات الدعم', 'قيد النطاق الجغرافي', 'الهاتف', 'الموقع الإلكتروني', 'البريد الإلكتروني', 'حساب التواصل', 'العنوان', 'منطقة تقريبية من مفتاح الهاتف', 'المصدر'];
/** A directory workbook shaped like the team's file: title rows, header on row 5, data below. */
function directoryWorkbook(records, options) {
  const rows = [['قاعدة بيانات المؤسسات والجهات المانحة'], [], ['قابلة للفرز والتصفية'], [], HEADER,
    ...records.map((record, i) => HEADER.map(column => column === 'م' ? String(i + 1) : record[column] ?? ''))];
  return buildXlsx({ 'الملخص': [['دليل'], ['إجمالي الجهات', records.length]], 'قاعدة البيانات': rows }, options);
}

module.exports = { buildXlsx, directoryWorkbook, zip, HEADER };
