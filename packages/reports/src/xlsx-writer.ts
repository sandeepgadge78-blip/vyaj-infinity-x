// Zero-dependency standards-based OOXML (.xlsx) writer & formula-safe CSV builder.
// Stores all INR money values as exact inline text strings (no Excel 15-digit float loss, no macros/formulas).

const enc = new TextEncoder();

export interface XlsxSheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly string[])[];
}

const CRC_TABLE = Uint32Array.from({length: 256}, (_, i) => {
  let c = i;
  for (let n = 0; n < 8; n++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  return value
// eslint-disable-next-line no-control-regex
    .replace(new RegExp("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ufffe\\uffff]", "gu"), '\ufffd')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colRef(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.trunc((n - 1) / 26);
  }
  return out;
}

function makeHeader(size: number, fields: readonly (readonly [number, 2 | 4, number])[]): Uint8Array {
  const arr = new Uint8Array(size);
  const view = new DataView(arr.buffer);
  for (const [offset, width, val] of fields) {
    if (width === 2) view.setUint16(offset, val, true);
    else view.setUint32(offset, val, true);
  }
  return arr;
}

function buildZipBytes(files: readonly (readonly [string, string])[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;

  for (const [path, content] of files) {
    const name = enc.encode(path);
    const data = enc.encode(content);
    const sum = crc32(data);
    const local = makeHeader(30, [
      [0, 4, 0x04034b50],
      [4, 2, 20],
      [8, 2, 0],
      [10, 2, 0],
      [12, 2, 33],
      [14, 4, sum],
      [18, 4, data.length],
      [22, 4, data.length],
      [26, 2, name.length]
    ]);
    const dir = makeHeader(46, [
      [0, 4, 0x02014b50],
      [4, 2, 20],
      [6, 2, 20],
      [14, 2, 33],
      [16, 4, sum],
      [20, 4, data.length],
      [24, 4, data.length],
      [28, 2, name.length],
      [42, 4, offset]
    ]);
    chunks.push(local, name, data);
    central.push(dir, name);
    offset += local.length + name.length + data.length;
    centralSize += dir.length + name.length;
  }

  const eocd = makeHeader(22, [
    [0, 4, 0x06054b50],
    [8, 2, files.length],
    [10, 2, files.length],
    [12, 4, centralSize],
    [16, 4, offset]
  ]);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...chunks, ...central, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';

function buildWorksheetXml(rows: readonly (readonly string[])[]): string {
  const body = rows
    .map((row, rIdx) => {
      const cells = row
        .map((cell, cIdx) => `<c r="${colRef(cIdx)}${rIdx + 1}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`)
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');
  return `${XML_DECL}<worksheet xmlns="${NS_MAIN}"><sheetData>${body}</sheetData></worksheet>`;
}

export function buildWorkbookBytes(sheets: readonly XlsxSheetSpec[]): Uint8Array {
  if (!sheets.length || sheets.length > 8) throw new RangeError('XLSX_SHEETS');
  const files: [string, string][] = [];
  const overrides: string[] = [];
  const rels: string[] = [];
  const sheetTags: string[] = [];

  sheets.forEach((s, idx) => {
    const n = idx + 1;
    const safeName = s.name.replace(/[[\]*?:/\\]/g, '_').slice(0, 31) || `Sheet${n}`;
    files.push([`xl/worksheets/sheet${n}.xml`, buildWorksheetXml(s.rows)]);
    overrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    rels.push(`<Relationship Id="rId${n}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    sheetTags.push(`<sheet name="${escapeXml(safeName)}" sheetId="${n}" r:id="rId${n}"/>`);
  });

  files.push(
    [
      '[Content_Types].xml',
      `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides.join('')}</Types>`
    ],
    [
      '_rels/.rels',
      `${XML_DECL}<Relationships xmlns="${NS_PKG}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ],
    [
      'xl/workbook.xml',
      `${XML_DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheetTags.join('')}</sheets></workbook>`
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML_DECL}<Relationships xmlns="${NS_PKG}">${rels.join('')}</Relationships>`
    ]
  );

  return buildZipBytes(files);
}

// Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) in exported CSV cells.
export function sanitizeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildSafeCsv(rows: readonly (readonly string[])[]): string {
  return '\uFEFF' + rows.map(r => r.map(sanitizeCsvCell).join(',')).join('\r\n') + '\r\n';
}
