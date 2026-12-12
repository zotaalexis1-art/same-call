import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  FEATURE,
  GUEST_LIMIT,
  PADDLE_PLANS,
  createSavedTemplate,
  deleteSavedTemplate,
  hasFeature,
  listSavedTemplates,
  paddlePlanFor,
  paddleSubscriptionAccess,
  planMetadata,
  processPaddleEvent,
  verifyPaddleSignature,
} from '../monetization.mjs';

const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-12T00:00:00.000Z');
const FUTURE = new Date(NOW + 30 * 24 * 60 * 60 * 1000).toISOString();
const LATER_FUTURE = new Date(NOW + 60 * 24 * 60 * 60 * 1000).toISOString();
const SUBJECT = 'google-user-1';

class Statement {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }

  bind(...args) {
    return new Statement(this.db, this.sql, args);
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null;
  }

  async all() {
    return { results: this.db.prepare(this.sql).all(...this.args) };
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class D1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(SCHEMA);
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }
}

function event(eventType, data, eventId = 'evt_1', occurredAt = new Date(NOW).toISOString()) {
  return { event_id: eventId, event_type: eventType, occurred_at: occurredAt, data };
}

function subscriptionData(overrides = {}) {
  return {
    id: 'sub_1',
    status: 'active',
    custom_data: { subject: SUBJECT, plan: 'monthly', feature: FEATURE },
    current_billing_period: { starts_at: new Date(NOW).toISOString(), ends_at: FUTURE },
    ...overrides,
  };
}

async function hmac(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

test('Freemium keeps the existing free workflow and measures only the legacy guest limit', () => {
  assert.equal(GUEST_LIMIT, 3);
  assert.equal(FEATURE, 'saved_templates');
});

test('Paddle monthly, annual and lifetime plans share one paid feature without invented prices', () => {
  assert.equal(PADDLE_PLANS.monthly.interval, 'monthly');
  assert.equal(PADDLE_PLANS.annual.interval, 'annual');
  assert.equal(PADDLE_PLANS.lifetime.interval, 'one-time');
  for (const plan of Object.values(PADDLE_PLANS)) {
    assert.equal(plan.provider, 'paddle');
    assert.equal(plan.feature, FEATURE);
    assert.equal(plan.price, null);
    assert.equal(plan.currency, null);
    assert.equal(plan.providerPriceConfigured, false);
    assert.equal(plan.checkoutEnabled, false);
  }
  assert.equal(planMetadata('monthly').name, PADDLE_PLANS.monthly.name);
});

test('Paddle signature verification authenticates the exact raw body and rejects tampering or replay-age', async () => {
  const secret = 'local-test-webhook-secret';
  const body = '{"event_id":"evt_1","event_type":"subscription.created"}';
  const timestamp = String(Math.floor(NOW / 1000));
  const digest = await hmac(secret, `${timestamp}:${body}`);
  const header = `ts=${timestamp};h1=${digest}`;

  assert.equal(await verifyPaddleSignature(body, header, secret, { now: NOW }), true);
  assert.equal(await verifyPaddleSignature(`${body} `, header, secret, { now: NOW }), false);
  assert.equal(await verifyPaddleSignature(body, header.replace(digest, '0'.repeat(64)), secret, { now: NOW }), false);
  assert.equal(await verifyPaddleSignature(body, header, secret, { now: NOW + 301_000 }), false);
  assert.equal(await verifyPaddleSignature(body, header, '', { now: NOW }), false);
  assert.equal(await verifyPaddleSignature(body, '', secret, { now: NOW }), false);
});

test('Paddle plan matching uses explicit custom_data or matching configured price IDs, never another product', () => {
  assert.equal(paddlePlanFor(subscriptionData(), {}), 'monthly');
  assert.equal(paddlePlanFor(subscriptionData({ custom_data: { subject: SUBJECT, plan: 'annual' } }), {}), 'annual');
  assert.equal(paddlePlanFor(subscriptionData({ custom_data: { subject: SUBJECT, plan: 'lifetime' } }), {}), 'lifetime');
  assert.equal(paddlePlanFor(subscriptionData({ custom_data: { subject: SUBJECT } }), {}), null);
  assert.equal(paddlePlanFor(subscriptionData({ custom_data: { subject: SUBJECT, plan: 'monthly', feature: 'other' } }), {}), null);
  assert.equal(
    paddlePlanFor(
      { items: [{ price: { id: 'pri_annual_test' } }], custom_data: { subject: SUBJECT } },
      { PADDLE_ANNUAL_PRICE_ID: 'pri_annual_test' },
    ),
    'annual',
  );
});

test('Monthly verified Paddle lifecycle grants and removes only the matching subject feature', async () => {
  const db = new D1();
  const created = event('subscription.created', subscriptionData());
  assert.equal((await processPaddleEvent(db, created, {}, NOW)).applied, true);
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 1000), true);
  assert.equal(await hasFeature(db, 'another-user', FEATURE, NOW + 1000), false);
  assert.equal(await hasFeature(db, SUBJECT, 'premium_exports', NOW + 1000), false);

  const updated = event(
    'subscription.updated',
    subscriptionData({ current_billing_period: { ends_at: LATER_FUTURE } }),
    'evt_2',
    new Date(NOW + 1000).toISOString(),
  );
  assert.equal((await processPaddleEvent(db, updated, {}, NOW + 1000)).applied, true);
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 2000), true);

  const canceled = event(
    'subscription.canceled',
    subscriptionData({ status: 'canceled', current_billing_period: null }),
    'evt_3',
    new Date(NOW + 2000).toISOString(),
  );
  assert.equal((await processPaddleEvent(db, canceled, {}, NOW + 2000)).applied, true);
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 3000), false);
});

test('Canceled monthly access can remain valid only until verified period end; inactive statuses revoke', async () => {
  const db = new D1();
  await processPaddleEvent(db, event('subscription.created', subscriptionData()), {}, NOW);
  await processPaddleEvent(
    db,
    event(
      'subscription.canceled',
      subscriptionData({ status: 'canceled' }),
      'evt_cancel',
      new Date(NOW + 1000).toISOString(),
    ),
    {},
    NOW + 1000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 2000), true);
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, Date.parse(FUTURE) + 1), false);

  await processPaddleEvent(
    db,
    event(
      'subscription.updated',
      subscriptionData({ status: 'paused', current_billing_period: null }),
      'evt_paused',
      new Date(NOW + 3000).toISOString(),
    ),
    {},
    NOW + 3000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 4000), false);
});

test('Annual verified Paddle subscriptions grant the corresponding entitlement until period end', async () => {
  const db = new D1();
  await processPaddleEvent(
    db,
    event(
      'subscription.activated',
      subscriptionData({
        custom_data: { subject: SUBJECT, plan: 'annual', feature: FEATURE },
        current_billing_period: { ends_at: new Date(NOW + 365 * 24 * 60 * 60 * 1000).toISOString() },
      }),
    ),
    {},
    NOW,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 1000), true);
  const row = await db.prepare('SELECT plan FROM access_grants WHERE subject=?').bind(SUBJECT).first();
  assert.equal(row.plan, 'annual');
});

test('Paddle subscription helpers accept only active/trialing verified periods or canceled time remaining', () => {
  assert.deepEqual(
    paddleSubscriptionAccess(event('subscription.updated', subscriptionData({ status: 'trialing' })), NOW),
    { active: true, expiresAt: Date.parse(FUTURE) },
  );
  assert.deepEqual(
    paddleSubscriptionAccess(event('subscription.past_due', subscriptionData({ status: 'past_due' })), NOW),
    { active: false, expiresAt: Date.parse(FUTURE) },
  );
});

test('Confirmed Lifetime one-time payment grants a lasting entitlement once; full refund revokes it', async () => {
  const db = new D1();
  const purchase = event('transaction.completed', {
    id: 'txn_1',
    status: 'completed',
    custom_data: { subject: SUBJECT, plan: 'lifetime', feature: FEATURE },
  });
  const first = await processPaddleEvent(db, purchase, {}, NOW);
  const duplicate = await processPaddleEvent(db, purchase, {}, NOW + 1000);
  assert.equal(first.applied, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.applied, false);
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 365 * 24 * 60 * 60 * 1000), true);
  const count = await db.prepare('SELECT COUNT(*) AS count FROM access_grants').first();
  assert.equal(count.count, 1);

  await processPaddleEvent(
    db,
    event(
      'adjustment.created',
      { id: 'adj_1', transaction_id: 'txn_1', action: 'refund', type: 'full', status: 'approved' },
      'evt_refund',
      new Date(NOW + 1000).toISOString(),
    ),
    {},
    NOW + 1000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 2000), false);
});

test('Pending or rejected refunds do not revoke; only verified approved full refunds revoke', async () => {
  const db = new D1();
  await processPaddleEvent(
    db,
    event('transaction.completed', { id: 'txn_1', custom_data: { subject: SUBJECT, plan: 'lifetime' } }),
    {},
    NOW,
  );
  for (const [eventId, status] of [['evt_pending', 'pending_approval'], ['evt_rejected', 'rejected']]) {
    await processPaddleEvent(
      db,
      event('adjustment.created', { transaction_id: 'txn_1', action: 'refund', type: 'full', status }, eventId, new Date(NOW + 1000).toISOString()),
      {},
      NOW + 1000,
    );
    assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 2000), true);
  }
});

test('Full chargeback reversal restores only an originally confirmed payment; partial refunds do not revoke', async () => {
  const db = new D1();
  await processPaddleEvent(
    db,
    event('transaction.completed', {
      id: 'txn_1',
      status: 'completed',
      custom_data: { subject: SUBJECT, plan: 'lifetime', feature: FEATURE },
    }),
    {},
    NOW,
  );
  await processPaddleEvent(
    db,
    event(
      'adjustment.created',
      { transaction_id: 'txn_1', action: 'refund', type: 'partial', status: 'approved' },
      'evt_partial',
      new Date(NOW + 1000).toISOString(),
    ),
    {},
    NOW + 1000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 2000), true);
  await processPaddleEvent(
    db,
    event(
      'adjustment.created',
      { transaction_id: 'txn_1', action: 'chargeback', type: 'full', status: 'approved' },
      'evt_chargeback',
      new Date(NOW + 3000).toISOString(),
    ),
    {},
    NOW + 3000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 4000), false);
  await processPaddleEvent(
    db,
    event(
      'adjustment.updated',
      { transaction_id: 'txn_1', action: 'chargeback_reverse', type: 'full', status: 'reversed' },
      'evt_reverse',
      new Date(NOW + 5000).toISOString(),
    ),
    {},
    NOW + 5000,
  );
  assert.equal(await hasFeature(db, SUBJECT, FEATURE, NOW + 6000), true);
});

test('Unknown, unmatched, duplicate and out-of-order provider events are safe no-ops or cannot overwrite newer access', async () => {
  const db = new D1();
  assert.equal((await processPaddleEvent(db, event('customer.created', { id: 'cus_1' }), {}, NOW)).applied, false);
  assert.equal((await processPaddleEvent(db, event('subscription.created', { id: 'sub_x' }, 'evt_unmatched'), {}, NOW)).applied, false);
  assert.equal(
    (await processPaddleEvent(db, event('subscription.created', subscriptionData({ custom_data: { subject: SUBJECT } }), 'evt_noplan'), {}, NOW)).applied,
    false,
  );

  await processPaddleEvent(
    db,
    event('subscription.updated', subscriptionData(), 'evt_new', new Date(NOW + 5000).toISOString()),
    {},
    NOW + 5000,
  );
  await processPaddleEvent(
    db,
    event(
      'subscription.updated',
      subscriptionData({ current_billing_period: { ends_at: LATER_FUTURE } }),
      'evt_old',
      new Date(NOW + 1000).toISOString(),
    ),
    {},
    NOW + 6000,
  );
  const row = await db.prepare('SELECT expires_at FROM access_grants WHERE id=?').bind('paddle_subscription:sub_1').first();
  assert.equal(row.expires_at, Date.parse(FUTURE));
});

test('Saved Call Templates are premium data saved per account, validated, bounded, listed, applied-ready and individually deleted', async () => {
  const db = new D1();
  const valid = { name: 'Weekly check-in', message: 'Hello! What changed this week?', language: 'en' };

  await assert.rejects(() => createSavedTemplate(db, SUBJECT, { ...valid, name: '' }, NOW), /name/i);
  await assert.rejects(() => createSavedTemplate(db, SUBJECT, { ...valid, message: 'x'.repeat(401) }, NOW), /message/i);
  await assert.rejects(() => createSavedTemplate(db, SUBJECT, { ...valid, language: 'de' }, NOW), /language/i);

  const created = await createSavedTemplate(db, SUBJECT, valid, NOW);
  assert.equal(created.name, valid.name);
  assert.equal(created.message, valid.message);
  assert.equal(created.language, 'en');
  assert.equal((await listSavedTemplates(db, SUBJECT)).length, 1);
  assert.equal((await listSavedTemplates(db, 'another-user')).length, 0);

  const other = await createSavedTemplate(db, 'another-user', valid, NOW + 1);
  assert.notEqual(other.id, created.id);
  assert.equal(await deleteSavedTemplate(db, SUBJECT, other.id), false);
  assert.equal(await deleteSavedTemplate(db, SUBJECT, created.id), true);
  assert.equal(await deleteSavedTemplate(db, SUBJECT, created.id), false);
  assert.equal((await listSavedTemplates(db, 'another-user')).length, 1);
});
