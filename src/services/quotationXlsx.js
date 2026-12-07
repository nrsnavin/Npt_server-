import fs from 'node:fs';
import company from '../config/company.js';
import { Sheet, xlsxBook } from '../utils/xlsxBook.js';
import { FREIGHT_LABELS, taxNoteFor } from './quotationPdf.js';

/**
 * The price quote as an Excel sheet, and the costing register — both laid out after the plant's
 * own "26-27-QUOTE" workbook.
 *
 *   `renderQuotationXlsx`  the '26-27 Quote' tab: the same form as the PDF [services/quotationPdf.js]
 *                          — banner, sender, buyer, the document's facts, a row per model with
 *                          its photograph, the tax note, remarks and the signature. What the
 *                          buyer gets; no cost, no Trade / Manufacture.
 *
 *   `renderCostingRegisterXlsx`  the 'Entry 26-27' tab: one row per model quoted, with the
 *                          costing behind its price — gram, ₹/kg, job work, hook, clips, print,
 *                          packing, Net Total and the 10 / 15 / 20% prices. Management and the
 *                          Quotation department only [services/pricingVisibility.js `seesCosting`].
 *
 * Generated per request from the record, as the PDF is: the record is the truth.
 */

const LOGO = (() => {
  try {
    return fs.readFileSync(new URL('../assets/navin-hangers-logo.png', import.meta.url));
  } catch {
    return null;
  }
})();
const SEAL = (() => {
  try {
    return fs.readFileSync(new URL('../assets/authorised-signature.png', import.meta.url));
  } catch {
    return null;
  }
})();

/* The sheet's colours: blue captions, a lavender banner. */
const BLUE = '1F6FC0';
const BANNER = 'D9D2E9';
const CREAM = 'FDF6E3';

const box = { border: true, v: 'top', wrap: true };
const caption = { ...box, bold: true, size: 9, color: BLUE };
const filled = { ...box, size: 10 };
const strong = { ...filled, bold: true };
const head = { border: true, bold: true, size: 9, color: BLUE, fill: BANNER, h: 'center', v: 'center', wrap: true };
const item = { border: true, size: 10, h: 'center', v: 'center', wrap: true };

const asDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
};

/** "PP : WHITE" — the resin the line was costed in, and its shade. */
export function specOf(line, resins = new Map()) {
  const resin = (resins.get(String(line._id)) || line.mould?.material || '').replace(/_/g, ' ').toUpperCase();
  return [resin, (line.colour || '').toUpperCase()].filter(Boolean).join(' : ');
}

const gstRateOf = (quotation) => {
  if (quotation.isExport) return 'Nil (export)';
  if (quotation.gstPercent != null && quotation.gstPercent !== '') return `${quotation.gstPercent} %`;
  const match = /(\d+(?:\.\d+)?)\s*%/.exec(company.gstNote || '');
  return match ? `${match[1]} %` : '';
};

/** Rows the item table is ruled to at least, so a two-model quote still reads as the whole form. */
const MIN_ITEM_ROWS = 8;
const ITEM_HEIGHT = 58;

/**
 * The customer's quote: one sheet, columns A–H as on the plant's sheet —
 * Sl | Model name | Material & colour | Image | HSN/SAC | GST rate | Quantity | Rate/Nos.
 * `photos` maps attachment key → bytes, as for the PDF; a missing or unreadable photo leaves
 * the cell empty.
 */
export function quotationSheet(quotation, photos = new Map(), resins = new Map()) {
  const sheet = new Sheet({ name: 'Quote', widths: [6, 22, 22, 15, 12, 9, 10, 12], gridlines: false, fitWidth: true });
  const customer = quotation.customer || {};

  /* ---- banner ---- */
  sheet.merge('A1:H2', 'PRICE QUOTE', { border: true, bold: true, size: 16, color: BLUE, fill: BANNER, h: 'center', v: 'center' });

  /* ---- sender (logo in A, name and address in B:C) ---- */
  sheet.merge('A3:A7', '', box);
  if (LOGO) sheet.image('A3:A7', LOGO, { pad: 2 });
  sheet.merge('B3:C3', company.name.toUpperCase(), { ...box, bold: true, size: 12, color: BLUE });
  const senderLines = [
    ...company.addressLines,
    [company.phone && `Ph: ${company.phone}`, company.mobile && `Mob: ${company.mobile}`].filter(Boolean).join(' / '),
    company.gstin && `GSTIN: ${company.gstin}`,
  ].filter(Boolean);
  sheet.merge('B4:C7', senderLines.join('\n'), { ...box, size: 9 });

  /* ---- the document's facts ---- */
  sheet.merge('D3:F3', 'Quote No.', caption);
  sheet.merge('G3:H3', 'Dated', caption);
  sheet.merge('D4:F4', quotation.number || '', strong);
  sheet.merge('G4:H4', asDate(quotation.quotedOn || quotation.sentAt || quotation.createdAt), strong);
  sheet.merge('D5:F5', 'Valid until', caption);
  sheet.merge('G5:H5', 'Mode/Terms of Payment', caption);
  sheet.merge('D6:F6', asDate(quotation.validUntil), filled);
  sheet.merge('G6:H6', quotation.paymentTerms || '', filled);
  sheet.merge('D7:F7', "Buyer's Ref./Order No.", caption);
  sheet.merge('D8:F9', quotation.enquiry?.number || '', filled);
  sheet.merge('G7:H9', FREIGHT_LABELS[quotation.freightTerms] || 'EX-Factory', { ...strong, h: 'center', v: 'center' });
  sheet.merge('D10:F10', 'Despatch through', caption);
  sheet.merge('G10:H10', 'Destination', caption);
  sheet.merge('D11:F13', '', filled);
  sheet.merge('G11:H13', customer.city || '', filled);
  sheet.merge('D14:H14', 'Terms of Delivery', caption);
  sheet.merge('D15:H15', quotation.deliveryTerms || 'Ex-factory', filled);

  /* ---- the buyer ---- */
  sheet.merge('A8:C8', 'Quote to', caption);
  sheet.merge('A9:A9', 'M/s', { ...box, bold: true });
  sheet.merge('B9:C9', customer.name || '', { ...box, bold: true, size: 11 });
  const address = [customer.address, [customer.city, customer.state].filter(Boolean).join(', ')].filter(Boolean).join('\n');
  sheet.merge('A10:C14', address, { ...box, size: 9 });
  sheet.merge('A15:C15', `GSTIN/UIN:${customer.gstin ? ` ${customer.gstin}` : ''}`, { ...box, bold: true, size: 9 });

  /* ---- the table head, two rows as on the sheet ---- */
  sheet.merge('A16:A16', 'Sl', head);
  sheet.merge('A17:A17', 'No.', head);
  sheet.merge('B16:D16', 'Description of Goods', head);
  sheet.merge('B17:B17', 'MODEL NAME', head);
  sheet.merge('C17:C17', 'MATERIAL & COLOUR', head);
  sheet.merge('D17:D17', 'IMAGE', head);
  sheet.merge('E16:E17', 'HSN/SAC', head);
  sheet.merge('F16:F17', 'GST Rate', head);
  sheet.merge('G16:G17', 'Quantity', head);
  sheet.merge('H16:H17', 'Rate/ Nos', head);

  /* ---- one row per model ---- */
  const lines = quotation.lines || [];
  const gst = gstRateOf(quotation);
  let row = 18;
  lines.forEach((line, index) => {
    sheet.height(row, ITEM_HEIGHT);
    sheet.set(`A${row}`, index + 1, item);
    sheet.set(`B${row}`, line.modelNumber || line.mould?.mouldCode || '', { ...item, bold: true });
    sheet.set(`C${row}`, specOf(line, resins), item);
    sheet.set(`D${row}`, '', item);
    const photo = line.mould?.photo?.key ? photos.get(line.mould.photo.key) : null;
    if (photo) sheet.image(`D${row}`, photo);
    sheet.set(`E${row}`, company.hsnCode, item);
    sheet.set(`F${row}`, gst, item);
    sheet.set(`G${row}`, '1 nos', item);
    sheet.set(`H${row}`, line.unitPrice == null ? '' : Number(line.unitPrice), { ...item, bold: true, numFmt: '0.00' });
    row += 1;
  });
  /* The ruled blank rows under the models, as the form carries them. */
  for (let blank = lines.length; blank < MIN_ITEM_ROWS; blank += 1) {
    sheet.height(row, 18);
    for (const col of 'ABCDEFGH') sheet.set(`${col}${row}`, '', item);
    row += 1;
  }

  /* ---- the tax note under the description columns ---- */
  sheet.height(row, 24);
  sheet.set(`A${row}`, '', item);
  sheet.merge(`B${row}:D${row}`, taxNoteFor(quotation), { border: true, bold: true, italic: true, size: 12, color: BLUE, fill: BANNER, h: 'center', v: 'center' });
  for (const col of 'EFGH') sheet.set(`${col}${row}`, '', item);
  row += 1;

  /* ---- remarks and the signature ---- */
  sheet.merge(`A${row}:F${row}`, 'Remarks:', caption);
  sheet.merge(`G${row}:H${row}`, 'E. & O.E', caption);
  row += 1;
  const remarks = [quotation.remarks, quotation.packing && `Packing: ${quotation.packing}`].filter(Boolean).join('\n');
  const bodyTop = row;
  for (let n = 0; n < 5; n += 1) sheet.height(row + n, 18);
  sheet.merge(`A${bodyTop}:F${bodyTop + 4}`, remarks, { ...box, size: 9, fill: CREAM });
  sheet.merge(`G${bodyTop}:H${bodyTop}`, 'Authorized Signature', { border: true, bold: true, italic: true, size: 9, color: BLUE, h: 'center', v: 'center' });
  sheet.merge(`G${bodyTop + 1}:H${bodyTop + 3}`, '', box);
  if (SEAL) sheet.image(`G${bodyTop + 1}:H${bodyTop + 3}`, SEAL);
  sheet.merge(`G${bodyTop + 4}:H${bodyTop + 4}`, quotation.assignedTo?.name ? `For ${company.name} — ${quotation.assignedTo.name}` : `For ${company.name}`, { border: true, size: 8, h: 'center', v: 'center', wrap: true });

  return sheet;
}

export const renderQuotationXlsx = (quotation, photos, resins) => xlsxBook([quotationSheet(quotation, photos, resins)]);

/* ------------------------------ The costing register ------------------------------ */

/** The 'Entry 26-27' columns, in the sheet's own words. */
export const REGISTER_COLUMNS = [
  'No', 'Date', 'Party', 'Hanger Model', 'Colour & material', 'Quoted Price', 'Minimum Selling Price',
  'TRADE / MANUFACTURE', 'Gram', 'Price', 'sub total', 'JobWork Cost', 'Hook Price', 'metal clips price',
  'Printing', 'Print Price', 'packing price', 'Net Total', '10%', '15%', '20%',
];

const amount = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) || Number(value) === 0 ? '' : Math.round(Number(value) * 100) / 100);

/**
 * One row per model on every quotation given, newest quotation first as the caller sorts them;
 * the date and party on a quotation's first row only, as the sheet writes them. The lines must
 * be full documents (their virtuals — sub total, Net Total, tiers — are read here).
 */
export function costingRegisterSheet(quotations, { title = 'Entry' } = {}) {
  const sheet = new Sheet({ name: title, widths: [14, 11, 24, 16, 18, 9, 10, 12, 7, 7, 8, 8, 7, 8, 11, 7, 8, 9, 8, 8, 8], landscape: true, fitWidth: true });
  const top = { border: true, bold: true, size: 11, h: 'center', v: 'center', fill: 'FDE7D2' };
  sheet.merge('A1:E1', 'Data Entry', top);
  sheet.merge('G1:U1', 'FORMULA', top);
  sheet.set('F1', '', top);
  REGISTER_COLUMNS.forEach((label, at) => sheet.set(`${String.fromCharCode(65 + at)}2`, label, { border: true, bold: true, size: 9, wrap: true, h: 'center', v: 'center', fill: 'FDE7D2' }));
  sheet.height(2, 30);
  sheet.freeze(2);

  const cell = { border: true, size: 10, v: 'center' };
  const money = { ...cell, numFmt: '0.00' };
  let row = 3;
  for (const quotation of quotations) {
    const resins = new Map((quotation.lines || []).map((line) => [String(line._id), line.materialRef?.name || line.material]).filter(([, resin]) => resin));
    (quotation.lines || []).forEach((line, index) => {
      const cost = line.cost || {};
      const tiers = line.tiers || {};
      const values = [
        quotation.number,
        index === 0 ? asDate(quotation.createdAt) : '',
        index === 0 ? quotation.customer?.name || '' : '',
        line.modelNumber || line.mould?.mouldCode || '',
        specOf(line, resins),
        amount(line.unitPrice),
        amount(line.minimumSellingPrice),
        line.procurement === 'trade' ? 'Trade' : 'Manufacture',
        amount(cost.gramWeight),
        amount(cost.rawMaterialRate),
        amount(line.materialCost),
        amount(cost.jobWorkCost),
        amount(cost.hookCost),
        amount(cost.metalClipsCost),
        line.printing || '',
        amount(cost.printingCost),
        amount(cost.packingCost),
        amount(line.totalCost),
        amount(tiers[10]),
        amount(tiers[15]),
        amount(tiers[20]),
      ];
      values.forEach((value, at) => sheet.set(`${String.fromCharCode(65 + at)}${row}`, value, typeof value === 'number' ? money : cell));
      row += 1;
    });
  }
  return sheet;
}

export const renderCostingRegisterXlsx = (quotations, options) => xlsxBook([costingRegisterSheet(quotations, options)]);
