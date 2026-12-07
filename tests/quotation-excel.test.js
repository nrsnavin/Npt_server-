/**
 * The quote as Excel, laid out after the plant's "26-27-QUOTE" workbook: the customer's price
 * quote ('26-27 Quote' tab) on every quotation, the costing register ('Entry 26-27' tab) for
 * Admin and the Quotation department, and the Excel copy sent with the PDF.
 *
 *   node --test tests/quotation-excel.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { withEnquiries } from './support/onEnquiry.js';
import { Sheet, imageSize, xlsxBook } from '../src/utils/xlsxBook.js';

/** The parts of an .xlsx by name — read from the local headers, as the writer puts the sizes there. */
function unzip(buffer) {
  const parts = {};
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const method = buffer.readUInt16LE(at + 8);
    const packed = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const extra = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    const data = buffer.subarray(start, start + packed);
    parts[name] = method === 8 ? inflateRawSync(data) : data;
    at = start + packed;
  }
  return parts;
}
const text = (parts, name) => parts[name]?.toString('utf8') || '';
/** Every string written in a sheet, in order. */
const strings = (xml) => [...xml.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((match) => match[1].replace(/&amp;/g, '&'));

/* A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/* -------- A mail server that keeps what it is sent -------- */
const mails = [];
const smtp = net.createServer((socket) => {
  let data = false;
  let buffer = '';
  const say = (line) => socket.write(`${line}\r\n`);
  say('220 test ESMTP');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    if (data) {
      const end = buffer.indexOf('\r\n.\r\n');
      if (end < 0) return;
      mails.push(buffer.slice(0, end));
      buffer = buffer.slice(end + 5);
      data = false;
      say('250 queued');
    }
    let at;
    while (!data && (at = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === 'DATA') { data = true; say('354 go ahead'); } else if (verb === 'QUIT') { say('221 bye'); socket.end(); } else say('250 ok');
    }
  });
});
await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));

process.env.JWT_SECRET = 'quotation-excel-test-secret';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(smtp.address().port);
process.env.SMTP_FROM = 'sales@navinhangers.com';
delete process.env.SMTP_USER;

const printed = [];
const log = console.log;
console.log = (...args) => {
  const line = args.join(' ');
  if (line.includes('[whatsapp] to')) printed.push(line);
  else log(...args);
};

let mongo;
let server;
let baseUrl;
let admin;
let nandhini;
let kumar;
let customer;
let pp;

const rawApi = async (path, { method = 'GET', body, token } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};
const api = withEnquiries(rawApi);
const file = async (path, token) => {
  const response = await fetch(`${baseUrl}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: response.status, type: response.headers.get('content-type'), disposition: response.headers.get('content-disposition'), body: Buffer.from(await response.arrayBuffer()) };
};
const signIn = async (email, password) => (await api('/api/auth/login', { method: 'POST', body: { email, password } })).json.data?.token;
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** A quotation of two models, the first costed in PP and priced. */
const quoted = async () => {
  const made = await api('/api/quotations', {
    method: 'POST', token: nandhini,
    body: {
      customer, paymentTerms: '30 days credit', validUntil: inDays(30), gstPercent: 18, remarks: 'Rates for white only',
      lines: [{ modelNumber: 'NCP-25', colour: 'White' }, { modelNumber: 'CB-802', unitPrice: 6.2, colour: 'Black' }],
    },
  });
  assert.equal(made.status, 201, made.json.message);
  const costed = await api(`/api/quotations/${made.json.data._id}/lines/${made.json.data.lines[0]._id}/cost`, {
    method: 'PATCH', token: kumar,
    body: { materialRef: pp, cost: { gramWeight: 22, rawMaterialRate: 95, jobWorkCost: 1.1, packingCost: 0.4 }, printing: '1 COLOUR', markupPercent: 20, unitPrice: 4.9 },
  });
  assert.equal(costed.status, 200, costed.json.message);
  return costed.json.data;
};

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongo.getUri();
  await mongoose.connect(process.env.MONGO_URI);
  const { default: app } = await import('../src/app.js');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await api('/api/auth/register', { method: 'POST', body: { name: 'Navin R', email: 'admin@np.com', password: 'Admin@12345', department: 'management' } });
  admin = await signIn('admin@np.com', 'Admin@12345');
  for (const person of [
    { name: 'Nandhini S', email: 'nandhini@np.com', password: 'Mktg@123456', department: 'marketing' },
    { name: 'Kumar Q', email: 'kumar@np.com', password: 'Quote@12345', department: 'quotation' },
  ]) {
    const made = await api('/api/users', { method: 'POST', token: admin, body: person });
    assert.equal(made.status, 201, made.json.message);
  }
  nandhini = await signIn('nandhini@np.com', 'Mktg@123456');
  kumar = await signIn('kumar@np.com', 'Quote@12345');
  const me = (await api('/api/auth/me', { token: nandhini })).json.data.id;
  pp = (await api('/api/materials', { method: 'POST', token: admin, body: { name: 'PP', code: 'PP-W', type: 'pp', colour: 'White', ratePerKg: 95 } })).json.data._id;
  customer = (await api('/api/customers', {
    method: 'POST', token: nandhini,
    body: { assignedTo: me, name: 'Samara Exports', mobile: '9840011223', email: 'buy@samara.in', city: 'Tiruppur', gstin: '33AAACS1234F1Z5' },
  })).json.data._id;
});

test.after(async () => {
  console.log = log;
  server?.close();
  smtp.close();
  await mongoose.connection.close();
  await mongo?.stop();
});

test('the workbook writer: merged boxes, numbers, borders and a picture fitted in its cell', () => {
  assert.deepEqual(imageSize(PNG), { type: 'png', width: 1, height: 1 });
  assert.equal(imageSize(Buffer.from('GIF89a................')), null, 'only PNG and JPEG are embedded');
  const sheet = new Sheet({ name: 'Quote', widths: [6, 20], gridlines: false, fitWidth: true });
  sheet.merge('A1:B2', 'PRICE QUOTE', { bold: true, border: true, fill: 'D9D2E9' });
  sheet.set('B3', 4.9, { numFmt: '0.00', border: true });
  sheet.height(4, 50);
  assert.equal(sheet.image('B4', PNG), true);
  assert.equal(sheet.image('B5', Buffer.from('not a picture')), false, 'an unreadable photo leaves the cell empty');
  const parts = unzip(xlsxBook([sheet]));
  const xml = text(parts, 'xl/worksheets/sheet1.xml');
  assert.match(xml, /<mergeCell ref="A1:B2"\/>/);
  assert.match(xml, /<c r="B3" s="\d+"><v>4\.9<\/v><\/c>/, 'a rate is a number Excel can add up');
  assert.match(xml, /showGridLines="0"/);
  assert.match(xml, /fitToWidth="1"/);
  assert.match(xml, /<drawing r:id="rId1"\/>/);
  assert.ok(parts['xl/media/image1.png'], 'the picture is in the file');
  assert.match(text(parts, 'xl/drawings/drawing1.xml'), /<xdr:col>1<\/xdr:col>/, 'anchored in column B');
  assert.match(text(parts, 'xl/styles.xml'), /<left style="thin">/);
  assert.match(text(parts, '[Content_Types].xml'), /drawing\+xml/);
});

test('the quote downloads as an Excel sheet laid out as the 26-27 Quote tab — no cost on it', async () => {
  const made = await quoted();
  const got = await file(`/api/quotations/${made._id}/xlsx`, nandhini);
  assert.equal(got.status, 200);
  assert.match(got.type, /spreadsheetml/);
  assert.match(got.disposition, /\.xlsx"/);
  const parts = unzip(got.body);
  const xml = text(parts, 'xl/worksheets/sheet1.xml');
  const words = strings(xml);
  for (const label of ['PRICE QUOTE', 'Quote No.', 'Dated', 'Mode/Terms of Payment', "Buyer's Ref./Order No.", 'Despatch through', 'Destination',
    'Terms of Delivery', 'Quote to', 'M/s', 'Sl', 'Description of Goods', 'MODEL NAME', 'MATERIAL & COLOUR', 'IMAGE', 'HSN/SAC', 'GST Rate', 'Quantity', 'Rate/ Nos',
    'GST 18% EXTRA', 'Remarks:', 'E. & O.E', 'Authorized Signature']) {
    assert.ok(words.includes(label), label);
  }
  assert.ok(words.includes(made.number), 'the app’s own quote number');
  assert.ok(words.includes('Samara Exports'));
  assert.ok(words.includes('30 days credit'), 'its payment terms');
  assert.ok(words.includes('NCP-25') && words.includes('CB-802'));
  assert.ok(words.includes('PP : WHITE'), 'the resin it was costed in, and the shade');
  assert.ok(words.includes('39269069') && words.includes('18 %') && words.includes('1 nos'));
  assert.ok(words.some((word) => word.includes('Rates for white only')), 'the remarks');
  assert.match(xml, /<c r="H18" s="\d+"><v>4\.9<\/v><\/c>/, 'the rate, as a number');
  assert.match(xml, /<c r="H19" s="\d+"><v>6\.2<\/v><\/c>/);
  for (const secret of ['Trade', 'Manufacture', '3.59', 'Net Total', '95']) {
    assert.ok(!words.some((word) => word === secret), `nothing of the costing: ${secret}`);
  }
  assert.ok(!/<v>3\.59<\/v>|<v>95<\/v>/.test(xml), 'no cost figure as a number either');
});

test('the costing register: one row per model with the sheet’s columns — Admin and Quotation only', async () => {
  const made = await quoted();
  const refused = await file('/api/quotations/register.xlsx', nandhini);
  assert.equal(refused.status, 403, 'marketing never gets the cost base');

  const got = await file(`/api/quotations/register.xlsx?from=${inDays(-1)}&to=${inDays(0)}`, kumar);
  assert.equal(got.status, 200);
  assert.match(got.disposition, /quote-register-.*\.xlsx"/);
  const xml = text(unzip(got.body), 'xl/worksheets/sheet1.xml');
  const words = strings(xml);
  for (const label of ['Data Entry', 'FORMULA', 'No', 'Date', 'Party', 'Hanger Model', 'Colour & material', 'Quoted Price', 'Minimum Selling Price',
    'TRADE / MANUFACTURE', 'Gram', 'Price', 'sub total', 'JobWork Cost', 'Hook Price', 'metal clips price', 'Printing', 'Print Price', 'packing price', 'Net Total', '10%', '15%', '20%']) {
    assert.ok(words.includes(label), label);
  }
  assert.ok(words.filter((word) => word === made.number).length >= 2, 'the number on every row of the quote');
  assert.ok(words.includes('Samara Exports'), 'the party, on the quote’s first row');
  assert.ok(words.includes('Manufacture') && words.includes('1 COLOUR'));
  /* 22 g × ₹95/kg = 2.09; + 1.10 + 0.40 = 3.59 Net Total; 10% → 3.95, 15% → 4.15, 20% → 4.35. */
  for (const figure of ['22', '95', '2.09', '1.1', '0.4', '3.59', '3.95', '4.15', '4.35', '4.9']) {
    assert.match(xml, new RegExp(`<v>${figure.replace('.', '\\.')}</v>`), figure);
  }
  assert.match(xml, /ySplit="2"/, 'the two head rows stay put');
  const admin_ = await file('/api/quotations/register.xlsx', admin);
  assert.equal(admin_.status, 200, 'Admin too');
});

test('sent with the Excel copy: attached to the email, a second document on WhatsApp, a link of its own', async () => {
  const made = await quoted();
  const sent = await api(`/api/quotations/${made._id}/send`, {
    method: 'POST', token: nandhini,
    body: { excel: true, email: { send: true, to: 'buy@samara.in', subject: 'Quote', body: 'Please find our quote.' }, whatsapp: { send: true, to: '9840011223', body: 'Our quote' } },
  });
  assert.equal(sent.status, 200, sent.json.message);
  const mail = mails.at(-1);
  assert.match(mail, new RegExp(`filename="?${made.number.replace(/[^A-Za-z0-9]/g, '.')}\\.pdf`));
  assert.match(mail, /\.xlsx"?/);
  assert.match(mail, /spreadsheetml/);

  const line = printed.at(-1);
  const xlsxLink = /(https?:\/\/\S+\.xlsx)/.exec(line)?.[1];
  const pdfLink = /(https?:\/\/\S+\.pdf)/.exec(line)?.[1];
  assert.ok(xlsxLink && pdfLink, line);
  const path = new URL(xlsxLink).pathname;
  const got = await file(path.startsWith('/api') ? path : `/api${path}`);
  assert.equal(got.status, 200);
  assert.ok(unzip(got.body)['xl/worksheets/sheet1.xml'], 'the link opens the Excel quote');

  /* A PDF link renamed .xlsx is not an Excel link: each is signed for its own kind. */
  const forged = new URL(pdfLink).pathname.replace(/\.pdf$/, '.xlsx');
  assert.equal((await file(forged.startsWith('/api') ? forged : `/api${forged}`)).status, 404);

  const preview = await api(`/api/quotations/${made._id}/send-preview`, { token: nandhini });
  assert.match(preview.json.data.excelAttachment, /\.xlsx$/);
});

test('unticked, only the PDF goes', async () => {
  const made = await quoted();
  const before = mails.length;
  const sent = await api(`/api/quotations/${made._id}/send`, {
    method: 'POST', token: nandhini,
    body: { excel: false, email: { send: true, to: 'buy@samara.in', subject: 'Quote', body: 'Please find our quote.' } },
  });
  assert.equal(sent.status, 200, sent.json.message);
  assert.equal(mails.length, before + 1);
  assert.doesNotMatch(mails.at(-1), /\.xlsx/);
});
