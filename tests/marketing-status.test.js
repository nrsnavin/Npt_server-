/**
 * The enquiry's marketing status [config/marketingStatuses.js, pipeline.controller
 * `setEnquiryMarketingStatus`]: set by hand, starting work where it should, following the
 * automation forward, and filtering the list.
 *
 *   node --test tests/marketing-status.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.RATE_LIMIT_MAX = '100000';
process.env.JWT_SECRET = 'marketing-status-test-secret';

let mongo;
let server;
let baseUrl;
let admin;
let nandhini;
let meera;
let priya;
let events;
let customerId;

const api = async (path, { method = 'GET', body, token } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};

const signIn = async (email, password) =>
  (await api('/api/auth/login', { method: 'POST', body: { email, password } })).json.data?.token;

const soon = (days = 3) => new Date(Date.now() + days * 86400000).toISOString();
const followUp = { nextAction: 'Call the buyer', nextFollowUpDate: soon() };
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

/** An enquiry moved to sample required, and the request that raised. */
async function requestSample(colour = 'Natural') {
  const enquiry = (await api('/api/enquiries', {
    method: 'POST',
    token: nandhini,
    body: {
      customer: customerId,
      requirement: { modelNumber: 'UTJRSH-0', category: 'shirt', material: 'plastic', colour },
      ...followUp,
    },
  })).json.data;
  await api(`/api/enquiries/${enquiry._id}/status`, {
    method: 'POST', token: nandhini, body: { status: 'sample_required', ...followUp },
  });
  await settle();
  const sample = (await api(`/api/samples?enquiry=${enquiry._id}`, { token: meera })).json.data[0];
  return { enquiry, sample };
}

const move = (id, body) => api(`/api/samples/${id}/status`, { method: 'POST', token: meera, body });
const queue = async () => (await api('/api/samples/queue', { token: meera })).json.data;
const rowOf = async (id) => (await queue()).rows.find((row) => String(row._id) === String(id));

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongo.getUri();
  await mongoose.connect(process.env.MONGO_URI);

  events = await import('../src/services/events.service.js');
  const { default: app } = await import('../src/app.js');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Navin R', email: 'admin@np.com', password: 'Admin@12345', department: 'management' },
  });
  admin = await signIn('admin@np.com', 'Admin@12345');
  for (const [name, email, department, password] of [
    ['Nandhini S', 'nandhini@np.com', 'marketing', 'Mktg@123456'],
    ['Meera S', 'meera@np.com', 'sampling', 'Samp@123456'],
    ['Priya R', 'priya@np.com', 'marketing', 'Mktg@123456'],
  ]) {
    await api('/api/users', { method: 'POST', token: admin, body: { name, email, password, department, productionInCharge: department === 'production' } });
  }
  nandhini = await signIn('nandhini@np.com', 'Mktg@123456');
  meera = await signIn('meera@np.com', 'Samp@123456');
  priya = await signIn('priya@np.com', 'Mktg@123456');

  const me = (await api('/api/auth/me', { token: nandhini })).json.data.id;
  customerId = (await api('/api/customers', {
    method: 'POST',
    token: nandhini,
    body: { assignedTo: me, name: 'Sri Kumaran Knits', gstin: '33AABCS1429B1ZP', mobile: '9876500011', email: 'buy@skk.in' },
  })).json.data._id;
});

test.after(async () => {
  events?.clearListeners();
  server?.close();
  await mongoose.connection.close();
  await mongo?.stop();
});



const raise = async () => (await api('/api/enquiries', {
  method: 'POST', token: nandhini,
  body: { customer: customerId, requirement: { modelNumber: 'UTJRSH-0', colour: 'Natural' }, ...followUp },
})).json.data;

const setMarketing = (id, status, token = nandhini) =>
  api(`/api/enquiries/${id}/marketing-status`, { method: 'POST', token, body: { status } });

const read = async (id) => (await api(`/api/enquiries/${id}`, { token: nandhini })).json.data;

test('a new enquiry starts at Enquiry received', async () => {
  const enquiry = await raise();
  assert.equal(enquiry.marketingStatus, 'enquiry_received');
  assert.equal(enquiry.currentMarketingStatus, 'enquiry_received');
});

test('marketing’s own steps are recorded without moving the sales stage', async () => {
  const enquiry = await raise();
  const set = await setMarketing(enquiry._id, 'photos_sent');
  assert.equal(set.status, 200, JSON.stringify(set.json));
  assert.equal(set.json.meta.movedTo, null);
  const after = await read(enquiry._id);
  assert.equal(after.marketingStatus, 'photos_sent');
  assert.equal(after.status, 'new');

  const timeline = (await api(`/api/enquiries/${enquiry._id}/timeline`, { token: nandhini })).json.data;
  const entry = timeline.find((row) => row.kind === 'marketing' && row.to === 'photos_sent');
  assert.ok(entry);
  assert.equal(entry.title, 'Photos sent');
  assert.equal(entry.by, 'Nandhini S');
});

test('Sample requested asks the sampling team; the sample going out moves it to Sample sent', async () => {
  const enquiry = await raise();
  const set = await setMarketing(enquiry._id, 'sample_requested');
  assert.equal(set.status, 200, JSON.stringify(set.json));
  assert.equal(set.json.meta.movedTo, 'sample_required');
  await settle();

  const sample = (await api(`/api/samples?enquiry=${enquiry._id}`, { token: meera })).json.data[0];
  assert.ok(sample, 'the sample request was raised');

  await move(sample._id, { status: 'sample_ready', noDetails: true, noDetailsReason: 'Not recorded in this test', noPhoto: true, noPhotoReason: 'No camera on the test bench' });
  await move(sample._id, { status: 'dispatched', deliveryMethod: 'direct', handedTo: 'Mr Ravi', dispatchedQuantity: 1 });
  await settle();
  const after = await read(enquiry._id);
  assert.equal(after.status, 'sample_feedback_pending');
  assert.equal(after.marketingStatus, 'sample_sent', 'marketing’s words followed the automation');
});

test('Quotation preparing opens the quotation; the automation never pulls marketing back', async () => {
  const enquiry = await raise();
  await setMarketing(enquiry._id, 'quotation_preparing');
  await settle();
  const quotes = (await api(`/api/quotations?enquiry=${enquiry._id}`, { token: admin })).json.data;
  assert.equal(quotes.length, 1, 'the quotation was opened');

  await setMarketing(enquiry._id, 'price_approved');
  const moved = await api(`/api/enquiries/${enquiry._id}/status`, {
    method: 'POST', token: nandhini, body: { status: 'negotiation', ...followUp },
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  const after = await read(enquiry._id);
  assert.equal(after.status, 'negotiation');
  assert.equal(after.marketingStatus, 'price_approved', 'negotiation reads as pricing discussion, which is behind');
});

test('the list filters by marketing status, reading old enquiries through their sales status', async () => {
  const fresh = await raise();
  const old = await raise();
  await mongoose.connection.db.collection('enquiries').updateOne(
    { _id: new mongoose.Types.ObjectId(old._id) }, { $unset: { marketingStatus: '' } }
  );
  await setMarketing(fresh._id, 'po_awaiting');

  const ids = async (status) =>
    (await api(`/api/enquiries?marketingStatus=${status}&limit=100`, { token: nandhini })).json.data.map((row) => row._id);
  assert.ok((await ids('po_awaiting')).includes(fresh._id));
  assert.ok(!(await ids('enquiry_received')).includes(fresh._id));
  assert.ok((await ids('enquiry_received')).includes(old._id), 'never set, still at Enquiry received by its sales status');

  const listed = (await api(`/api/enquiries?limit=100`, { token: nandhini })).json.data.find((row) => row._id === old._id);
  assert.equal(listed.currentMarketingStatus, 'enquiry_received');
});

test('only the owner (or Admin) sets it, and only to a known status', async () => {
  const enquiry = await raise();
  assert.equal((await setMarketing(enquiry._id, 'photos_sent', priya)).status, 404);
  assert.equal((await setMarketing(enquiry._id, 'nonsense')).status, 400);
  assert.equal((await setMarketing(enquiry._id, 'task_closed', admin)).status, 200);
});

test('raising a department task moves the marketing status: the sales ones forward, the plant’s six by the last asked', async () => {
  const enquiry = await raise();
  const ask = (kind, extra = {}) => api(`/api/enquiries/${enquiry._id}/handoffs`, {
    method: 'POST', token: admin, body: { kind, note: `${kind} please`, addToOpen: true, ...extra },
  });
  const status = async () => (await read(enquiry._id)).marketingStatus;

  assert.equal((await ask('create_quotation')).status, 201);
  assert.equal(await status(), 'quotation_preparing');
  assert.equal((await ask('sample_request', { brief: { items: [{ model: 'UTJRSH-0', quantity: '2' }] } })).status, 201);
  assert.equal(await status(), 'quotation_preparing', 'a sample asked later does not pull it back');

  assert.equal((await ask('ask_edd')).status, 201);
  assert.equal(await status(), 'production');
  assert.equal((await ask('mould_issue', { brief: { problem: 'Flash on the hook boss' } })).status, 201);
  assert.equal(await status(), 'mould', 'a mould raised during production reads Mould');
  assert.equal((await ask('ask_assembling_edd')).status, 201);
  assert.equal(await status(), 'assembling');
  assert.equal((await ask('quality_check')).status, 201);
  assert.equal(await status(), 'qc');
  assert.equal((await ask('invoice_dispatch')).status, 201);
  assert.equal(await status(), 'dispatch');
  assert.equal((await ask('lr_copy')).status, 201);
  assert.equal(await status(), 'lr_copy');

  const history = (await read(enquiry._id)).marketingStatusHistory.map((entry) => entry.to);
  assert.deepEqual(history.slice(-6), ['production', 'mould', 'assembling', 'qc', 'dispatch', 'lr_copy']);

  assert.equal((await setMarketing(enquiry._id, 'task_closed')).status, 200);
  const again = await ask('ask_edd');
  assert.equal(again.json.data.addedTo, true, 'added to Production’s open task');
  assert.equal(await status(), 'task_closed', 'nothing pulls it back out of Task Closed');
});

test('a Quality Issue reads QC, as a Quality Check does', async () => {
  const enquiry = await raise();
  const ask = (kind, extra = {}) => api(`/api/enquiries/${enquiry._id}/handoffs`, {
    method: 'POST', token: admin, body: { kind, note: `${kind} please`, ...extra },
  });
  assert.equal((await ask('ask_edd')).status, 201);
  assert.equal((await ask('quality_issue', { brief: { problem: 'Hooks pulling out under load' } })).status, 201);
  assert.equal((await read(enquiry._id)).marketingStatus, 'qc');
});

/* ---------------- The status picked by hand offers the department's task [STATUS_TASK] ---------------- */

const newEnquiry = async () => (await api('/api/enquiries', {
  method: 'POST', token: nandhini,
  body: { customer: customerId, requirement: { modelNumber: 'NH-420', category: 'shirt' }, ...followUp },
})).json.data;
const pick = (id, status, token = nandhini) => api(`/api/enquiries/${id}/marketing-status`, { method: 'POST', token, body: { status, asks: true } });

test('a status picked on the screen offers its department’s task, and raises nothing by itself', async () => {
  const enquiry = await newEnquiry();
  const sample = await pick(enquiry._id, 'sample_requested');
  assert.equal(sample.status, 200, sample.json.message);
  assert.deepEqual([sample.json.meta.suggest.kind, sample.json.meta.suggest.department, sample.json.meta.suggest.open], ['sample_request', 'sampling', null]);
  assert.equal(sample.json.meta.movedTo, null, 'asked, not raised');
  await settle();
  assert.equal((await api(`/api/samples?enquiry=${enquiry._id}`, { token: meera })).json.data.length, 0, 'no sample until the person says so');

  for (const [status, kind, department] of [
    ['production', 'ask_edd', 'production'], ['dispatch', 'invoice_dispatch', 'despatch'],
    ['payment_pending', 'team_payment_followup', 'payment_collection'], ['lr_copy', 'lr_copy', 'reception'],
    ['po_received', 'po_so', 'order_confirmation'], ['qc', 'quality_check', 'quality'],
  ]) {
    const moved = await pick(enquiry._id, status, admin);
    assert.equal(moved.status, 200, `${status}: ${moved.json.message}`);
    assert.deepEqual([moved.json.meta.suggest.kind, moved.json.meta.suggest.department], [kind, department], status);
  }
  const label = await pick(enquiry._id, 'photos_sent', admin);
  assert.equal(label.json.meta.suggest, null, 'a status that raises nothing offers nothing');
  const closing = await pick(enquiry._id, 'task_closed', admin);
  assert.equal(closing.json.meta.suggest.kind, 'task_closed', 'Task Closed offers the close-out');
});

test('a department that already has the task open: the task is named, not offered twice', async () => {
  const enquiry = await newEnquiry();
  const sent = await api(`/api/enquiries/${enquiry._id}/handoffs`, { method: 'POST', token: nandhini, body: { kind: 'sample_request', brief: { items: [{ model: 'NH-420', quantity: '2' }] } } });
  assert.equal(sent.status, 201, sent.json.message);
  await pick(enquiry._id, 'photos_sent');
  const again = await pick(enquiry._id, 'sample_requested');
  assert.equal(String(again.json.meta.suggest.open._id), String(sent.json.data.task._id));
});

test('an older screen that does not ask still starts the sample by itself', async () => {
  const enquiry = await newEnquiry();
  const old = await api(`/api/enquiries/${enquiry._id}/marketing-status`, { method: 'POST', token: nandhini, body: { status: 'sample_requested' } });
  assert.equal(old.json.meta.movedTo, 'sample_required');
  assert.equal(old.json.meta.suggest, null);
});

test('moved back, Admin is offered the later departments’ open tasks; forward or marketing: none', async () => {
  const enquiry = await newEnquiry();
  const quote = await api(`/api/enquiries/${enquiry._id}/handoffs`, { method: 'POST', token: nandhini, body: { kind: 'create_quotation', brief: { models: 'NH-420', quantity: '5000', targetPrice: '4.5' } } });
  assert.equal(quote.status, 201, quote.json.message);
  const forward = await pick(enquiry._id, 'pricing_discussion', admin);
  assert.deepEqual(forward.json.meta.later, [], 'forward: nothing to close');
  const back = await pick(enquiry._id, 'sample_requested', admin);
  assert.deepEqual(back.json.meta.later.map((task) => [task.kind, task.department]), [['create_quotation', 'quotation']]);
  assert.equal(String(back.json.meta.later[0]._id), String(quote.json.data.task._id));
  /* Marketing moving back is not offered it — closing a department task outright is Admin's. */
  await pick(enquiry._id, 'quotation_sent', admin);
  const byMarketing = await pick(enquiry._id, 'photos_sent');
  assert.deepEqual(byMarketing.json.meta.later, []);
  /* Admin closes it with the existing close: the list empties. */
  const closed = await api(`/api/workspace/todos/${quote.json.data.task._id}/admin-close`, { method: 'POST', token: admin, body: { reason: 'Moved back to samples' } });
  assert.equal(closed.status, 200, closed.json.message);
  await pick(enquiry._id, 'quotation_sent', admin);
  assert.deepEqual((await pick(enquiry._id, 'photos_sent', admin)).json.meta.later, []);
});

test('an enquiry with no follow-up set still takes the status — the next step is written for it', async () => {
  const enquiry = await newEnquiry();
  const Enquiry = mongoose.model('Enquiry');
  await Enquiry.updateOne({ _id: enquiry._id }, { $unset: { nextAction: 1, nextFollowUpDate: 1 } });
  const asked = await pick(enquiry._id, 'sample_requested', admin);
  assert.equal(asked.status, 200, asked.json.message);
  /* An older screen, which starts the work itself: the enquiry moves, with a next step of its own. */
  const old = await api(`/api/enquiries/${enquiry._id}/marketing-status`, { method: 'POST', token: admin, body: { status: 'quotation_preparing' } });
  assert.equal(old.status, 200, old.json.message);
  const saved = await Enquiry.findById(enquiry._id).lean();
  assert.ok(saved.nextAction, 'a next action written');
  assert.ok(saved.nextFollowUpDate > new Date(), 'and a follow-up day');
});
