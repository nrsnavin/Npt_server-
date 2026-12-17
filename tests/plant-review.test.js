/**
 * The review: what matters now, and what a model is allowed to say about it [BLUEPRINT §25].
 *
 * The plant already raises six kinds of alarm on a timer. Nothing here is unflagged — the
 * problem is that six sweeps produce a pile nobody can triage before nine o'clock. So this
 * ranks, and the tests below are mostly about the boundary that makes ranking safe rather than
 * about the ranking itself.
 *
 * The property under test, stated once: **every figure on the screen comes from a Mongo query.**
 * The model is handed a closed list of findings and returns ids and one sentence each about the
 * *ordering*. It cannot invent a problem, a quantity, a customer or a date, because it is never
 * asked for one and its picks are an `enum` of the ids it was given. A model asked to "find the
 * important problems" from raw records would produce findings that read perfectly and are false
 * — "SCM is 40,000 pieces short" when they are 400 — and nobody could tell from the sentence.
 *
 * These run with no `ANTHROPIC_API_KEY`, so the ranking under test is the computed severity —
 * which is right, because a key is optional here and that is what will run most days.
 *
 *   node --test tests/plant-review.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { raiseEnquiryFor, withEnquiries } from './support/onEnquiry.js';

import { reviewFindings, reviewModelConfigured } from '../src/services/plantReview.llm.js';
import { over, since } from '../src/services/plantFindings.service.js';

process.env.JWT_SECRET = 'plant-review-test-secret';
process.env.RATE_LIMIT_MAX = '100000';
delete process.env.ANTHROPIC_API_KEY;

let mongo;
let server;
let baseUrl;
let admin;
let kavitha;    // despatch
let suresh;     // production
let customer;

const rawApi = async (path, { method = 'GET', body, token } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};

/**
 * Who a token belongs to.
 *
 * Creating a customer names its owner now, rather than inheriting whoever posted the
 * request — see `assertCanOwnBuyer`. These fixtures always meant "the person making this call
 * owns it", which is what they relied on the old default for; this says it out loud.
 */
const tokenOwnerId = async (token) => (await api('/api/auth/me', { token })).json.data.id;

const signIn = async (email, password) => {
  const { json } = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  return json.data?.token;
};

/**
 * A date exactly N whole days from now, and not N calendar days at noon.
 *
 * The findings measure age as *elapsed whole days* — `floor((now - then) / a day)` — so a date
 * set twelve calendar days back at noon is eleven-and-a-half days elapsed when the suite runs in
 * the morning and twelve when it runs in the evening. Anchoring to `Date.now()` makes the figure
 * the assertions check the same whatever time of day the tests run.
 */
const days = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000);

/* Samples, costings, quotations and orders are raised on an enquiry — see tests/support/onEnquiry.js. */
const api = withEnquiries(rawApi);

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongo.getUri();
  await mongoose.connect(process.env.MONGO_URI);

  const { default: app } = await import('../src/app.js');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Navin R', email: 'admin@np.com', password: 'Admin@12345', department: 'management' },
  });
  admin = await signIn('admin@np.com', 'Admin@12345');

  for (const person of [
    { name: 'Kavitha D', email: 'kavitha@np.com', password: 'Desp@123456', department: 'despatch' },
    { name: 'Suresh P', email: 'suresh@np.com', password: 'Prod@123456', department: 'production' },
  ]) {
    await api('/api/users', { method: 'POST', token: admin, body: { ...person, productionInCharge: person.department === 'production' } });
  }
  kavitha = await signIn('kavitha@np.com', 'Desp@123456');
  suresh = await signIn('suresh@np.com', 'Prod@123456');

  const made = await api('/api/customers', {
    method: 'POST', token: admin,
    body: { assignedTo: await tokenOwnerId(admin), name: 'SCM Garments Pvt Ltd', customerType: 'garment_factory', city: 'Tiruppur', state: 'Tamil Nadu' },
  });
  customer = made.json.data;

  /* A line twelve days past the buyer's date, and nothing made. Production's problem. */
  const { default: SalesOrder } = await import('../src/models/SalesOrder.js');
  const { default: User } = await import('../src/models/User.js');
  const navin = await User.findOne({ email: 'admin@np.com' });

  await SalesOrder.create({
    number: 'SO-REVIEW-1',
    customer: customer._id,
    enquiry: (await raiseEnquiryFor({ customer: customer._id, owner: navin._id }))._id,
    assignedTo: navin._id,
    createdBy: navin._id,
    status: 'production_running',
    lines: [
      {
        modelNumber: 'NPT-400S',
        quantity: 50000,
        unitPrice: 8,
        deliveryDate: days(-12),
        production: { producedQty: 0, status: 'running' },
      },
    ],
  });
});

test.after(async () => {
  server?.close();
  await mongoose.connection.close();
  await mongo?.stop();
});

/* ------------------------------ What it actually finds ------------------------------ */

test('a line past the buyer\'s date turns up in production\'s brief, with real figures', async () => {
  const review = await api('/api/workspace/review', { token: suresh });

  assert.equal(review.status, 200, review.json.message);
  const late = review.json.data.findings.find((f) => f.kind === 'production_late');
  assert.ok(late, 'the finding is there');
  assert.equal(late.department, 'production');
  /* The numbers are the database's, so they can be checked against it. */
  assert.match(late.headline, /1 line is past the date the buyer was given/);
  assert.match(late.detail, /50,000 pieces still to make/);
  assert.match(late.detail, /NPT-400S on SO-REVIEW-1 for SCM Garments Pvt Ltd/);
  assert.match(late.detail, /12 days over/);
  assert.ok(late.link.startsWith('/orders/'), 'and it says where to go');
});

test('severity rises with age and breadth, and is what orders the list', async () => {
  const review = await api('/api/workspace/review', { token: admin });
  const findings = review.json.data.findings;

  assert.ok(findings.length >= 1);
  for (let index = 1; index < findings.length; index += 1) {
    assert.ok(
      findings[index - 1].severity >= findings[index].severity,
      'the findings arrive in severity order, so a failed review still leaves a sensible list'
    );
  }
  /* Every finding has one, and it is on the scale the screen expects. */
  for (const finding of findings) {
    assert.ok(finding.severity > 0 && finding.severity <= 100, `${finding.kind}: ${finding.severity}`);
    assert.ok(finding.id, 'and an id the ranking can name it by');
  }
});

/* -------------------------------- Who sees what -------------------------------- */

test('a department sees what it can clear, and not what it cannot', async () => {
  /*
   * A despatch clerk can do nothing about a held press, and a brief that tells them about one
   * is a brief they stop reading — which costs the mornings it would have been useful.
   */
  const theirs = await api('/api/workspace/review', { token: kavitha });
  assert.equal(theirs.json.meta.scope, 'despatch');
  for (const finding of theirs.json.data.findings) {
    assert.equal(finding.department, 'despatch', `${finding.kind} is not despatch's`);
  }
  assert.ok(
    !theirs.json.data.findings.some((f) => f.kind === 'production_late'),
    'production\'s late line is not on despatch\'s brief'
  );
});

test('management and admins see the whole plant', async () => {
  /* The audience §25's red flag is for: a managing director wants every department's trouble in
     one ordering, not their own. */
  const wide = await api('/api/workspace/review', { token: admin });
  assert.equal(wide.json.meta.scope, 'plant');
  assert.ok(
    wide.json.data.findings.some((f) => f.department === 'production'),
    'production is in it'
  );
});

test('a department reader can ask for the wider view, deliberately', async () => {
  const asked = await api('/api/workspace/review?scope=plant', { token: kavitha });
  assert.equal(asked.json.meta.scope, 'plant');
  assert.ok(asked.json.data.findings.some((f) => f.department === 'production'));
});

test('somebody with no department gets an empty brief rather than an error', async () => {
  await api('/api/users', {
    method: 'POST', token: admin,
    body: { name: 'Unfiled U', email: 'unfiled@np.com', password: 'Unfi@123456', department: 'quality' },
  });
  const unfiled = await signIn('unfiled@np.com', 'Unfi@123456');
  const { default: User } = await import('../src/models/User.js');
  await User.updateOne({ email: 'unfiled@np.com' }, { $unset: { department: 1 } });

  const review = await api('/api/workspace/review', { token: unfiled });
  assert.equal(review.status, 200, 'a dashboard an admin has not finished setting up shows no red box');
  assert.deepEqual(review.json.data.findings, []);
  assert.equal(review.json.meta.scope, null);
});

/* ---------------------- What the ranking is allowed to return ---------------------- */

test('with no key the computed severity is the ranking', async () => {
  assert.equal(reviewModelConfigured(), false);

  const findings = [
    { id: 'f1', kind: 'a', department: 'despatch', headline: 'h', detail: 'd', severity: 90 },
    { id: 'f2', kind: 'b', department: 'despatch', headline: 'h', detail: 'd', severity: 40 },
  ];
  const review = await reviewFindings(findings);

  assert.equal(review.from, 'rules');
  assert.deepEqual(review.picks.map((p) => p.id), ['f1', 'f2']);
  /* No sentence, because the rules have nothing to say about the ordering beyond the number. */
  assert.deepEqual(review.picks.map((p) => p.why), [null, null]);
  assert.equal(review.summary, null);
});

test('an empty plant produces an empty review rather than a blank panel of nothing', async () => {
  const review = await reviewFindings([]);
  assert.deepEqual(review, { picks: [], summary: null, from: 'rules' });
});

test('the brief never carries more than five picks', async () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    id: `f${index + 1}`, kind: `k${index}`, department: 'despatch',
    headline: 'h', detail: 'd', severity: 90 - index,
  }));
  const review = await reviewFindings(many);
  assert.equal(review.picks.length, 5, 'a brief that lists everything is the pile it replaced');
});

/* ------------------------ Nothing is raised from it ------------------------ */

test('the review raises no to-do: there is no raise to press', async () => {
  const { default: Todo } = await import('../src/models/Todo.js');
  const before = await Todo.countDocuments({ originKey: /^review:/ });
  const pressed = await api('/api/workspace/review/raise', {
    method: 'POST', token: admin, body: { kind: 'production_late', department: 'production' },
  });
  assert.equal(pressed.status, 404, 'the route is gone');
  assert.equal(await Todo.countDocuments({ originKey: /^review:/ }), before);
});

/* ------------------------------ How it says a day count ------------------------------ */

test('a day count reads as a sentence at every edge, including zero and one', () => {
  /*
   * Small, and it earns its place: three separate wrong sentences came out of these two
   * functions during the build — "1 days over", "-1 days ago" and "today ago" — and every one
   * was caught by reading the screen, because no fixture happens to land on a date that is
   * exactly today or exactly one day old. A brief is read in ten seconds; a sentence that does
   * not parse costs it the reader's confidence in the figures beside it, which are right.
   */
  assert.equal(over(0), 'due today', 'never "0 days over"');
  assert.equal(over(1), '1 day over', 'never "1 days over"');
  assert.equal(over(12), '12 days over');
  assert.equal(over(-3), 'due today', 'a date still ahead is not "-3 days over"');

  assert.equal(since(0), 'today', 'never "0 days ago", and never "today ago"');
  assert.equal(since(1), 'yesterday');
  assert.equal(since(5), '5 days ago');
  assert.equal(since(-1), 'today', 'a record stamped later today is not "-1 days ago"');

  /* The two are not interchangeable — which is why there are two. Each reads inside its own
     sentence: "…, due today" and "came from production today". */
  assert.notEqual(over(0), since(0));
});


/* ----------------------------------- Money ----------------------------------- */

test('money owed past its date is in the brief, even behind years of paid invoices', async () => {
  const { default: Receivable } = await import('../src/models/Receivable.js');
  const { default: User } = await import('../src/models/User.js');
  const navin = await User.findOne({ email: 'admin@np.com' });
  const base = { customer: customer._id, order: new mongoose.Types.ObjectId(), assignedTo: navin._id };

  /* Six hundred settled invoices from the years before — what a live plant's collection holds. */
  await Receivable.insertMany(Array.from({ length: 600 }, (_, n) => ({
    ...base,
    number: `RCV-OLD-${n}`,
    invoice: { number: `INV-OLD-${n}`, date: days(-400), value: 10000 },
    dueBy: days(-370),
    receipts: [{ amount: 10000, receivedAt: days(-372), recordedBy: navin._id }],
  })));
  /* And one that is not: ₹2,50,000 invoiced, ₹50,000 in, twenty days past due. */
  const owed = await Receivable.create({
    ...base,
    number: 'RCV-OWED-1',
    invoice: { number: 'INV-OWED-1', date: days(-50), value: 250000 },
    dueBy: days(-20),
    receipts: [{ amount: 50000, receivedAt: days(-30), recordedBy: navin._id }],
  });

  try {
    const review = await api('/api/workspace/review', { token: admin });
    assert.equal(review.status, 200, review.json.message);
    const money = review.json.data.findings.find((finding) => finding.kind === 'money_overdue');
    assert.ok(money, 'overdue money is a finding');
    assert.equal(money.value, 200000, 'what is still owed, not what was invoiced');
    assert.equal(money.count, 1);
    assert.match(money.detail, /RCV-OWED-1/);
  } finally {
    await Receivable.deleteMany({ $or: [{ _id: owed._id }, { number: /^RCV-OLD-/ }] });
  }
});

test('finished stock nobody has sent is in despatch’s brief, less what consignments already claim', async () => {
  const { default: SalesOrder } = await import('../src/models/SalesOrder.js');
  const { default: Dispatch } = await import('../src/models/Dispatch.js');
  const { default: User } = await import('../src/models/User.js');
  const navin = await User.findOne({ email: 'admin@np.com' });

  const made = await SalesOrder.create({
    number: 'SO-STANDING-1',
    customer: customer._id,
    enquiry: (await raiseEnquiryFor({ customer: customer._id, owner: navin._id }))._id,
    assignedTo: navin._id,
    createdBy: navin._id,
    status: 'production_completed',
    lines: [{
      modelNumber: 'NPT-450V', quantity: 12000, unitPrice: 9, deliveryDate: days(-3),
      production: { producedQty: 12000, readyQty: 12000, status: 'completed' },
    }],
  });
  /* 5,000 already on a consignment being packed: 7,000 are standing. */
  const claimed = await Dispatch.create({
    number: 'DSP-STANDING-1', order: made._id, customer: customer._id, assignedTo: navin._id, raisedBy: navin._id,
    status: 'packing', lines: [{ orderLine: made.lines[0]._id, modelNumber: 'NPT-450V', quantity: 5000 }],
  });

  try {
    const review = await api('/api/workspace/review', { token: kavitha });
    assert.equal(review.status, 200, review.json.message);
    const standing = review.json.data.findings.find((finding) => finding.kind === 'dispatch_stock_standing');
    assert.ok(standing, 'finished stock left standing is a finding');
    assert.match(standing.headline, /^7,000 finished pieces/);
  } finally {
    await Dispatch.deleteOne({ _id: claimed._id });
    await SalesOrder.deleteOne({ _id: made._id });
  }
});
