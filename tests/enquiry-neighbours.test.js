/**
 * Previous and next on an enquiry, in the list it was opened from [pipeline.controller
 * `enquiryNeighbours`]: the same filters and sort as the list, where it stands ("3 of 5"), and a
 * place kept for one that has just left the list.
 *
 *   node --test tests/enquiry-neighbours.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.RATE_LIMIT_MAX = '100000';
process.env.JWT_SECRET = 'enquiry-neighbours-test-secret';

let mongo;
let server;
let baseUrl;
let admin;
let nandhini;
let priya;
let events;
const raised = [];

const api = async (path, { method = 'GET', body, token } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};
const signIn = async (email, password) => (await api('/api/auth/login', { method: 'POST', body: { email, password } })).json.data?.token;
const soon = () => new Date(Date.now() + 3 * 86400000).toISOString();
const neighbours = async (id, query = '', token = admin) => api(`/api/enquiries/${id}/neighbours${query ? `?${query}` : ''}`, { token });
const list = async (query, token = admin) => (await api(`/api/enquiries?${query}`, { token })).json.data.map((row) => row._id);

test.before(async () => {
  mongo = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongo.getUri();
  await mongoose.connect(process.env.MONGO_URI);
  events = await import('../src/services/events.service.js');
  const { default: app } = await import('../src/app.js');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  await api('/api/auth/register', { method: 'POST', body: { name: 'Navin R', email: 'admin@np.com', password: 'Admin@12345', department: 'management' } });
  admin = await signIn('admin@np.com', 'Admin@12345');
  for (const [name, email] of [['Nandhini S', 'nandhini@np.com'], ['Priya R', 'priya@np.com']]) {
    await api('/api/users', { method: 'POST', token: admin, body: { name, email, password: 'Mktg@123456', department: 'marketing' } });
  }
  nandhini = await signIn('nandhini@np.com', 'Mktg@123456');
  priya = await signIn('priya@np.com', 'Mktg@123456');
  const me = (await api('/api/auth/me', { token: nandhini })).json.data.id;
  const buyers = [];
  for (const name of ['Sri Kumaran Knits', 'SCM Garments']) {
    buyers.push((await api('/api/customers', { method: 'POST', token: nandhini, body: { assignedTo: me, name, mobile: `98765000${buyers.length}1` } })).json.data._id);
  }
  /* Five enquiries, two of them on the same day, so the order needs its tiebreak. */
  for (const [at, buyer, model] of [[0, 0, 'A-1'], [1, 1, 'B-2'], [1, 0, 'C-3'], [2, 1, 'D-4'], [3, 0, 'E-5']]) {
    const made = await api('/api/enquiries', {
      method: 'POST', token: nandhini,
      body: {
        customer: buyers[buyer], enquiryDate: new Date(Date.UTC(2026, 10, 1 + at)).toISOString(),
        requirement: { modelNumber: model, category: 'shirt', material: 'plastic' }, nextAction: 'Call', nextFollowUpDate: soon(),
      },
    });
    assert.equal(made.status, 201, made.json.message);
    raised.push(made.json.data);
  }
});

test.after(async () => {
  events?.clearListeners();
  server?.close();
  await mongoose.connection.close();
  await mongo?.stop();
});

test('previous and next follow the list’s own order, with where it stands', async () => {
  const order = await list('open=true&limit=50');
  assert.equal(order.length, 5);
  const middle = order[2];
  const got = await neighbours(middle, 'open=true');
  assert.equal(got.status, 200, got.json.message);
  assert.equal(got.json.data.position, 3);
  assert.equal(got.json.data.total, 5);
  assert.equal(got.json.data.previous._id, order[1]);
  assert.equal(got.json.data.next._id, order[3]);
  assert.match(got.json.data.next.number, /^ENQ-/);
  assert.ok(got.json.data.next.customer, 'the buyer, to say on the button');

  const first = await neighbours(order[0], 'open=true');
  assert.equal(first.json.data.previous, null, 'nothing before the first');
  const last = await neighbours(order[4], 'open=true');
  assert.equal(last.json.data.next, null, 'nothing after the last');
});

test('the same search and sort as the list it came from', async () => {
  const byNumber = await list('open=true&sort=number&limit=50');
  const got = await neighbours(byNumber[1], 'open=true&sort=number');
  assert.equal(got.json.data.previous._id, byNumber[0]);
  assert.equal(got.json.data.next._id, byNumber[2]);

  const scm = await list('open=true&search=SCM&limit=50');
  assert.equal(scm.length, 2, 'searching the buyer’s name');
  const inScm = await neighbours(scm[0], 'open=true&search=SCM');
  assert.equal(inScm.json.data.total, 2);
  assert.equal(inScm.json.data.next._id, scm[1]);
});

test('one that has left the list is placed by where it was: the next is the one now in its place', async () => {
  const order = await list('search=Kumaran&limit=50');
  /* An enquiry not in this list at all, with the position it had. */
  const outside = (await list('search=SCM&limit=50'))[0];
  const got = await neighbours(outside, 'search=Kumaran&at=2');
  assert.equal(got.json.data.position, null);
  assert.equal(got.json.data.next._id, order[1]);
  assert.equal(got.json.data.previous._id, order[0]);
  const none = await neighbours(outside, 'search=Kumaran');
  assert.equal(none.json.data.next, null, 'no place given, nothing to step to');
});

test('scoped as the list is: another salesperson walks only their own book', async () => {
  const got = await neighbours(raised[0]._id, 'open=true', priya);
  assert.equal(got.status, 200);
  assert.equal(got.json.data.total, 0, 'none of Nandhini’s enquiries are in Priya’s list');
  assert.equal(got.json.data.next, null);
});
