import { zip } from './xlsxWriter.js';

/**
 * A styled .xlsx — for documents laid out as a form, not just a table: the price quote as an
 * Excel sheet [services/quotationXlsx.js]. Merged cells, borders, fills, fonts, number formats,
 * row heights and pictures; no library, like the plain writer it sits beside
 * [utils/xlsxWriter.js], whose zip it shares.
 *
 *   const sheet = new Sheet({ name: 'Quote', widths: [6, 22, 20] });
 *   sheet.merge('A1:C2', 'PRICE QUOTE', { bold: true, size: 16, fill: 'D9D2E9', h: 'center' });
 *   sheet.set('A3', 4.9, { numFmt: '0.00', border: true });
 *   sheet.image('B5:B5', pngBytes);
 *   xlsxBook([sheet]);   // → Buffer
 *
 * A style is a plain object — { bold, italic, size, color, fill, h, v, wrap, border, numFmt } —
 * the same object twice is the same style in the file.
 */

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/** "A" for 0, "AA" for 26. */
export const columnName = (index) => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

/** "D18" → { col: 3, row: 17 } (0-based). */
export function cellAt(ref) {
  const match = /^([A-Z]+)(\d+)$/.exec(String(ref).toUpperCase());
  if (!match) throw new Error(`Not a cell: ${ref}`);
  const col = [...match[1]].reduce((total, letter) => total * 26 + (letter.charCodeAt(0) - 64), 0) - 1;
  return { col, row: Number(match[2]) - 1 };
}

/** "A1:H2" → its two corners; a single cell is its own range. */
export function rangeAt(ref) {
  const [from, to = from] = String(ref).split(':');
  const a = cellAt(from);
  const b = cellAt(to);
  return { top: Math.min(a.row, b.row), left: Math.min(a.col, b.col), bottom: Math.max(a.row, b.row), right: Math.max(a.col, b.col) };
}

const refOf = (col, row) => `${columnName(col)}${row + 1}`;

/* ------------------------------ Pictures ------------------------------ */

/** Width and height of a PNG or JPEG, from its header; null for anything else. */
export function imageSize(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24) return null;
  if (bytes.readUInt32BE(0) === 0x89504e47) {
    return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) { at += 1; continue; }
      const marker = bytes[at + 1];
      const length = bytes.readUInt16BE(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
      }
      at += 2 + length;
    }
  }
  return null;
}

/* Excel's own conversions: a column of width w characters is w·7+5 px (Calibri 11); a point is 4/3 px. */
const DEFAULT_WIDTH = 8.43;
const DEFAULT_HEIGHT = 15;
const columnPx = (width) => Math.trunc((width ?? DEFAULT_WIDTH) * 7 + 5);
const rowPx = (points) => Math.round((points ?? DEFAULT_HEIGHT) * (4 / 3));
const EMU = 9525;

/* ------------------------------ The sheet ------------------------------ */

export class Sheet {
  constructor({ name = 'Sheet1', widths = [], gridlines = true, landscape = false, fitWidth = false } = {}) {
    this.name = name;
    this.widths = widths;
    this.gridlines = gridlines;
    this.landscape = landscape;
    this.fitWidth = fitWidth;
    this.cells = new Map();
    this.heights = new Map();
    this.merges = [];
    this.images = [];
    this.frozenRows = 0;
  }

  /** One cell: a string, a number, or empty; with its style. */
  set(ref, value, style = null) {
    const { col, row } = cellAt(ref);
    this.cells.set(`${row}:${col}`, { row, col, value, style });
    return this;
  }

  /** The style on every cell of a range, keeping what each one holds. */
  style(ref, style) {
    const range = rangeAt(ref);
    for (let row = range.top; row <= range.bottom; row += 1) {
      for (let col = range.left; col <= range.right; col += 1) {
        const key = `${row}:${col}`;
        const cell = this.cells.get(key);
        this.cells.set(key, { row, col, value: cell?.value ?? null, style });
      }
    }
    return this;
  }

  /**
   * A merged box: the value in its first cell, the style on every cell — Excel draws a merged
   * box's border from the cells along its edge, so all of them carry it.
   */
  merge(ref, value, style = null) {
    const range = rangeAt(ref);
    this.style(ref, style);
    this.set(refOf(range.left, range.top), value, style);
    if (range.bottom > range.top || range.right > range.left) this.merges.push(ref);
    return this;
  }

  /** A row's height in points (1-based row number, as Excel shows it). */
  height(rowNumber, points) {
    this.heights.set(rowNumber - 1, points);
    return this;
  }

  freeze(rows) {
    this.frozenRows = rows;
    return this;
  }

  /**
   * A picture fitted inside a range, centred, a few pixels in from the edges — never stretched.
   * Anything not a PNG or a JPEG is skipped: the cell stays empty and the sheet still opens.
   */
  image(ref, bytes, { pad = 4 } = {}) {
    const size = imageSize(bytes);
    if (!size || !size.width || !size.height) return false;
    const range = rangeAt(ref);
    const colWidths = [];
    for (let col = range.left; col <= range.right; col += 1) colWidths.push(columnPx(this.widths[col]));
    const rowHeights = [];
    for (let row = range.top; row <= range.bottom; row += 1) rowHeights.push(rowPx(this.heights.get(row)));
    const boxWidth = colWidths.reduce((a, b) => a + b, 0) - pad * 2;
    const boxHeight = rowHeights.reduce((a, b) => a + b, 0) - pad * 2;
    if (boxWidth <= 0 || boxHeight <= 0) return false;
    const scale = Math.min(boxWidth / size.width, boxHeight / size.height);
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    /* Where the top-left corner lands: walk the columns and rows to the cell it falls in. */
    const place = (start, lengths, offset) => {
      let at = start;
      let left = offset;
      for (const length of lengths) {
        if (left < length) break;
        left -= length;
        at += 1;
      }
      return { at, offset: left };
    };
    const x = place(range.left, colWidths, pad + Math.round((boxWidth - width) / 2));
    const y = place(range.top, rowHeights, pad + Math.round((boxHeight - height) / 2));
    this.images.push({ bytes, type: size.type, col: x.at, colOff: x.offset, row: y.at, rowOff: y.offset, width, height });
    return true;
  }
}

/* ------------------------------ Styles ------------------------------ */

const BASE_NUMFMT = { General: 0, '0': 1, '0.00': 2, '@': 49 };

class Styles {
  constructor() {
    this.fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.numFmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.byKey = new Map();
  }

  static indexOf(list, xml) {
    const at = list.indexOf(xml);
    if (at !== -1) return at;
    list.push(xml);
    return list.length - 1;
  }

  id(style) {
    if (!style) return 0;
    const key = JSON.stringify(style);
    if (this.byKey.has(key)) return this.byKey.get(key);
    const font = Styles.indexOf(this.fonts, `<font>${style.bold ? '<b/>' : ''}${style.italic ? '<i/>' : ''}${style.underline ? '<u/>' : ''}<sz val="${style.size || 11}"/>${style.color ? `<color rgb="FF${style.color}"/>` : ''}<name val="Calibri"/></font>`);
    const fill = style.fill ? Styles.indexOf(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (name) => (style.border ? `<${name} style="${style.border === 'medium' ? 'medium' : 'thin'}"><color rgb="FF000000"/></${name}>` : `<${name}/>`);
    const border = style.border ? Styles.indexOf(this.borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
    let numFmt = 0;
    if (style.numFmt) {
      if (style.numFmt in BASE_NUMFMT) numFmt = BASE_NUMFMT[style.numFmt];
      else {
        let at = this.numFmts.findIndex((code) => code === style.numFmt);
        if (at === -1) at = this.numFmts.push(style.numFmt) - 1;
        numFmt = 164 + at;
      }
    }
    const align = style.h || style.v || style.wrap
      ? `<alignment${style.h ? ` horizontal="${style.h}"` : ''} vertical="${style.v || 'center'}"${style.wrap ? ' wrapText="1"' : ''}/>`
      : '';
    this.xfs.push(`<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`);
    const id = this.xfs.length - 1;
    this.byKey.set(key, id);
    return id;
  }

  xml() {
    const numFmts = this.numFmts.length
      ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((code, at) => `<numFmt numFmtId="${164 + at}" formatCode="${esc(code)}"/>`).join('')}</numFmts>`
      : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts}<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts><fills count="${this.fills.length}">${this.fills.join('')}</fills><borders count="${this.borders.length}">${this.borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

/* ------------------------------ The parts ------------------------------ */

function sheetXml(sheet, styles, drawingId) {
  const rows = new Map();
  for (const cell of sheet.cells.values()) {
    if (!rows.has(cell.row)) rows.set(cell.row, []);
    rows.get(cell.row).push(cell);
  }
  for (const row of sheet.heights.keys()) if (!rows.has(row)) rows.set(row, []);
  const body = [...rows.keys()].sort((a, b) => a - b).map((row) => {
    const height = sheet.heights.get(row);
    const cells = rows.get(row).sort((a, b) => a.col - b.col).map(({ col, value, style }) => {
      const ref = refOf(col, row);
      const s = styles.id(style);
      const sAttr = s ? ` s="${s}"` : '';
      if (value === null || value === undefined || value === '') return `<c r="${ref}"${sAttr}/>`;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${sAttr}><v>${value}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
    }).join('');
    return `<row r="${row + 1}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');

  const cols = sheet.widths.length
    ? `<cols>${sheet.widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width ?? DEFAULT_WIDTH}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const pane = sheet.frozenRows
    ? `<pane ySplit="${sheet.frozenRows}" topLeftCell="A${sheet.frozenRows + 1}" activePane="bottomLeft" state="frozen"/>`
    : '';
  const view = `<sheetViews><sheetView workbookViewId="0"${sheet.gridlines ? '' : ' showGridLines="0"'}>${pane}</sheetView></sheetViews>`;
  const merges = sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
  const setup = `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${sheet.landscape ? 'landscape' : 'portrait'}"${sheet.fitWidth ? ' fitToWidth="1" fitToHeight="0"' : ''}/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheet.fitWidth ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ''}${view}<sheetFormatPr defaultRowHeight="${DEFAULT_HEIGHT}"/>${cols}<sheetData>${body}</sheetData>${merges}${setup}${drawingId ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

function drawingXml(images, firstMedia) {
  const anchors = images.map((image, at) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${image.col}</xdr:col><xdr:colOff>${image.colOff * EMU}</xdr:colOff><xdr:row>${image.row}</xdr:row><xdr:rowOff>${image.rowOff * EMU}</xdr:rowOff></xdr:from><xdr:ext cx="${image.width * EMU}" cy="${image.height * EMU}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${at + 2}" name="Picture ${at + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${at + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${image.width * EMU}" cy="${image.height * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join('');
  const rels = images.map((image, at) => `<Relationship Id="rId${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${firstMedia + at}.${image.type === 'png' ? 'png' : 'jpeg'}"/>`).join('');
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`,
    rels: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
  };
}

/** The workbook: one sheet per entry, in order; the first opens. */
export function xlsxBook(sheets) {
  const styles = new Styles();
  const parts = [];
  const overrides = [];
  let media = 1;
  let drawings = 0;

  sheets.forEach((sheet, at) => {
    const number = at + 1;
    let drawingId = null;
    if (sheet.images.length) {
      drawings += 1;
      drawingId = drawings;
      const drawing = drawingXml(sheet.images, media);
      parts.push({ name: `xl/drawings/drawing${drawingId}.xml`, data: drawing.xml });
      parts.push({ name: `xl/drawings/_rels/drawing${drawingId}.xml.rels`, data: drawing.rels });
      parts.push({
        name: `xl/worksheets/_rels/sheet${number}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingId}.xml"/></Relationships>`,
      });
      overrides.push(`<Override PartName="/xl/drawings/drawing${drawingId}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
      for (const image of sheet.images) {
        parts.push({ name: `xl/media/image${media}.${image.type === 'png' ? 'png' : 'jpeg'}`, data: image.bytes });
        media += 1;
      }
    }
    parts.push({ name: `xl/worksheets/sheet${number}.xml`, data: sheetXml(sheet, styles, drawingId) });
    overrides.push(`<Override PartName="/xl/worksheets/sheet${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });

  const names = sheets.map((sheet, at) => esc(String(sheet.name || `Sheet${at + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)));
  return zip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides.join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, at) => `<sheet name="${name}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, at) => `<Relationship Id="rId${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${at + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: styles.xml() },
    ...parts,
  ]);
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
