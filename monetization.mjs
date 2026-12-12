export const FEATURE = 'saved_templates';
export const GUEST_LIMIT = 3;
export const TEMPLATE_LIMIT = 50;
export const PADDLE_PROVIDER = 'paddle';
export const PADDLE_WEBHOOK_PATH = '/account-api/paddle-webhook';

const DAY = 24 * 60 * 60 * 1000;

function publicPlan(name, interval, description, extra = {}) {
  return Object.freeze({
    id: `same_call_saved_templates_${name}`,
    name: `Saved Call Templates — ${name[0].toUpperCase() + name.slice(1)}`,
    description,
    provider: PADDLE_PROVIDER,
    feature: FEATURE,
    interval,
    price: null,
    currency: null,
    providerPriceConfigured: false,
    checkoutEnabled: false,
    ...extra,
  });
}

export const PADDLE_PLANS = Object.freeze({
  monthly: publicPlan(
    'monthly',
    'monthly',
    'Save reusable language + message templates. Billed monthly when an owner-approved Paddle price is configured.',
    { id: 'same_call_saved_templates_monthly' },
  ),
  annual: publicPlan(
    'annual',
    'annual',
    'Save reusable language + message templates. Billed yearly when an owner-approved Paddle price is configured.',
    { id: 'same_call_saved_templates_annual', name: 'Saved Call Templates — Annual' },
  ),
  lifetime: publicPlan(
    'lifetime',
    'one-time',
    'Save reusable language + message templates permanently after one confirmed payment when an approved price is configured.',
    { id: 'same_call_saved_templates_lifetime', name: 'Saved Call Templates — Lifetime' },
  ),
});

export function planMetadata(plan, env = {}) {
  const key = plan === 'yearly' ? 'annual' : plan;
  const selected = PADDLE_PLANS[key];
  if (!selected) throw new Error(`Unknown Paddle plan: ${plan}`);
  return {
    ...selected,
    providerPriceConfigured: Boolean(providerPriceId(key, env)),
    checkoutEnabled: false,
  };
}

export function paidFeatureMetadata(env = {}) {
  return {
    id: FEATURE,
    name: 'Saved Call Templates',
    description: 'Reuse your language and opening message instead of retyping it for every call.',
    freeWorkflowRemainsAvailable: true,
    templateLimit: TEMPLATE_LIMIT,
    checkoutEnabled: false,
    provider: PADDLE_PROVIDER,
    plans: ['monthly', 'annual', 'lifetime'].map(plan => planMetadata(plan, env)),
    blocker: 'Owner/provider approval, an approved price, and Paddle checkout configuration are still required.',
  };
}

function providerPriceId(plan, env = {}) {
  if (plan === 'monthly') {
    return env.PADDLE_SAVED_TEMPLATES_MONTHLY_PRICE_ID || env.PADDLE_MONTHLY_PRICE_ID || '';
  }
  if (plan === 'annual') {
    return env.PADDLE_SAVED_TEMPLATES_ANNUAL_PRICE_ID || env.PADDLE_ANNUAL_PRICE_ID || env.PADDLE_YEARLY_PRICE_ID || '';
  }
  if (plan === 'lifetime') {
    return env.PADDLE_SAVED_TEMPLATES_LIFETIME_PRICE_ID || env.PADDLE_LIFETIME_PRICE_ID || '';
  }
  return '';
}

function planAliases(plan) {
  if (plan === 'monthly') return ['monthly', 'saved_templates_monthly', 'same_call_saved_templates_monthly', 'same_call_premium_monthly'];
  if (plan === 'annual') return ['annual', 'yearly', 'saved_templates_annual', 'same_call_saved_templates_annual', 'same_call_premium_annual'];
  if (plan === 'lifetime') return ['lifetime', 'saved_templates_lifetime', 'same_call_saved_templates_lifetime', 'same_call_premium_lifetime'];
  return [];
}

function customData(data) {
  return data?.custom_data && typeof data.custom_data === 'object' ? data.custom_data : {};
}

export function paddleSubject(data) {
  const custom = customData(data);
  const value = custom.subject || custom.same_call_subject || custom.account_subject || custom.user_id;
  return typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : '';
}

export function paddlePlanFor(data, env = {}) {
  const custom = customData(data);
  if (custom.feature && custom.feature !== FEATURE) return null;
  const explicit = String(custom.plan || custom.same_call_plan || custom.plan_name || '').trim().toLowerCase();
  for (const plan of ['monthly', 'annual', 'lifetime']) {
    if (planAliases(plan).includes(explicit)) return plan;
  }

  const priceIds = [];
  const items = Array.isArray(data?.items) ? data.items : [];
  for (const item of items) {
    const price = item?.price ?? item?.price_details ?? {};
    const id = item?.price_id || item?.priceId || price?.id || price?.price_id;
    if (typeof id === 'string') priceIds.push(id);
  }
  if (typeof data?.price_id === 'string') priceIds.push(data.price_id);
  if (typeof data?.price?.id === 'string') priceIds.push(data.price.id);
  for (const plan of ['monthly', 'annual', 'lifetime']) {
    const configuredId = providerPriceId(plan, env);
    if (configuredId && priceIds.includes(configuredId)) return plan;
  }
  return null;
}

function parseTime(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const parsed = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function periodEnd(data) {
  const period = data?.current_billing_period ?? data?.current_period ?? data?.billing_period ?? {};
  return parseTime(
    period?.ends_at ??
      period?.end_at ??
      period?.endsAt ??
      data?.current_period_end ??
      data?.period_end ??
      data?.next_billed_at ??
      data?.next_billing_at,
  );
}

function eventOccurredAt(event, now) {
  return parseTime(event?.occurred_at) ?? parseTime(event?.occurredAt) ?? now;
}

function upsertGrant(db, grant, now) {
  return db.prepare(`
    INSERT INTO access_grants (
      id, subject, feature, source, plan, provider_id, active, expires_at,
      event_occurred_at, updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      subject=excluded.subject,
      feature=excluded.feature,
      source=excluded.source,
      plan=excluded.plan,
      provider_id=excluded.provider_id,
      active=excluded.active,
      expires_at=excluded.expires_at,
      event_occurred_at=excluded.event_occurred_at,
      updated_at=excluded.updated_at
    WHERE excluded.event_occurred_at >= access_grants.event_occurred_at
  `).bind(
    grant.id,
    grant.subject,
    FEATURE,
    PADDLE_PROVIDER,
    grant.plan,
    grant.providerId,
    grant.active ? 1 : 0,
    grant.expiresAt ?? null,
    grant.occurredAt,
    now,
  ).run();
}

export function paddleSubscriptionAccess(event, now = Date.now()) {
  const data = event?.data ?? {};
  const eventType = event?.event_type ?? event?.eventType ?? '';
  const status = String(data.status || eventType.replace('subscription.', '') || '').toLowerCase();
  const expiresAt = periodEnd(data);
  const typeCanceled = eventType === 'subscription.canceled' || status === 'canceled';
  const typeInactive = ['subscription.past_due', 'subscription.paused'].includes(eventType) || ['past_due', 'paused'].includes(status);
  let active = false;
  if (!typeInactive) {
    if (['active', 'trialing'].includes(status) || eventType === 'subscription.activated' || eventType === 'subscription.resumed') {
      active = Boolean(expiresAt);
    }
    if (eventType === 'subscription.created' && ['active', 'trialing', ''].includes(status)) active = Boolean(expiresAt);
    if (eventType === 'subscription.trialing') active = Boolean(expiresAt);
    if (eventType === 'subscription.renewed' || eventType === 'subscription.updated') {
      active = Boolean(expiresAt) && !['canceled', 'past_due', 'paused'].includes(status);
    }
    if (eventType === 'subscription.created' || eventType === 'subscription.activated' || eventType === 'subscription.resumed') {
      active = Boolean(expiresAt) && !['canceled', 'past_due', 'paused'].includes(status);
    }
  }
  if (typeCanceled) active = Boolean(expiresAt && expiresAt > now);
  if (typeInactive && !typeCanceled) active = false;
  return { active, expiresAt };
}

function matchingLifetimePrice(data, env) {
  const custom = customData(data);
  const explicit = String(custom.plan || custom.same_call_plan || custom.plan_name || '').trim().toLowerCase();
  if (planAliases('lifetime').includes(explicit)) return true;
  if (custom.feature && custom.feature !== FEATURE) return false;
  return paddlePlanFor(data, env) === 'lifetime';
}

async function claimEvent(db, event, eventType, occurredAt, now, provider = PADDLE_PROVIDER) {
  const claim = await db.prepare(`
    INSERT OR IGNORE INTO webhook_events
      (provider, event_id, event_type, occurred_at, received_at, applied)
    VALUES (?,?,?,?,?,0)
  `).bind(provider, event.event_id, eventType, occurredAt, now).run();
  return Number(claim?.meta?.changes ?? claim?.changes ?? 0) === 1;
}

async function releaseClaim(db, eventId, provider = PADDLE_PROVIDER) {
  await db.prepare('DELETE FROM webhook_events WHERE provider=? AND event_id=?').bind(provider, eventId).run();
}

async function finishClaim(db, eventId, applied, provider = PADDLE_PROVIDER) {
  await db.prepare('UPDATE webhook_events SET applied=? WHERE provider=? AND event_id=?')
    .bind(applied ? 1 : 0, provider, eventId).run();
}

export async function processPaddleEvent(db, event, env = {}, now = Date.now()) {
  if (!event || typeof event !== 'object' || typeof event.event_id !== 'string' || event.event_id.length === 0 || event.event_id.length > 256) {
    throw new TypeError('A Paddle event_id is required.');
  }
  if (typeof event.event_type !== 'string' || event.event_type.length === 0 || event.event_type.length > 128) {
    throw new TypeError('A Paddle event_type is required.');
  }
  const eventId = event.event_id;
  const eventType = event.event_type;
  const occurredAt = eventOccurredAt(event, now);
  if (await db.prepare('SELECT 1 AS found FROM webhook_events WHERE provider=? AND event_id=?')
    .bind(PADDLE_PROVIDER, eventId).first()) {
    return { received: true, duplicate: true, applied: false, reason: 'duplicate_event' };
  }
  const claimed = await claimEvent(db, event, eventType, occurredAt, now);
  if (!claimed) return { received: true, duplicate: true, applied: false, reason: 'duplicate_event' };

  try {
    let applied = false;
    let reason = 'unmatched_event';
    const data = event.data && typeof event.data === 'object' ? event.data : {};
    const plan = paddlePlanFor(data, env);
    const subject = paddleSubject(data);

    if (eventType.startsWith('subscription.') && (plan === 'monthly' || plan === 'annual')) {
      const providerId = typeof data.id === 'string' && data.id ? data.id : '';
      const knownSubscriptionEvents = new Set([
        'subscription.activated',
        'subscription.canceled',
        'subscription.created',
        'subscription.imported',
        'subscription.past_due',
        'subscription.paused',
        'subscription.renewed',
        'subscription.resumed',
        'subscription.trialing',
        'subscription.updated',
      ]);
      if (knownSubscriptionEvents.has(eventType) && providerId && subject) {
        const access = paddleSubscriptionAccess(event, occurredAt);
        await upsertGrant(db, {
          id: `paddle_subscription:${providerId}`,
          subject,
          plan,
          providerId,
          active: access.active,
          expiresAt: access.expiresAt,
          occurredAt,
        }, now);
        applied = true;
        reason = access.active ? 'access_verified' : 'access_updated';
      }
    } else if (eventType === 'transaction.completed' && matchingLifetimePrice(data, env) && subject) {
      const providerId = typeof data.id === 'string' && data.id ? data.id : '';
      const status = String(data.status || 'completed').toLowerCase();
      if (providerId && ['completed', 'paid', 'succeeded'].includes(status)) {
        await upsertGrant(db, {
          id: `paddle_transaction:${providerId}`,
          subject,
          plan: 'lifetime',
          providerId,
          active: true,
          expiresAt: null,
          occurredAt,
        }, now);
        applied = true;
        reason = 'lifetime_access_granted';
      }
    } else if (eventType === 'adjustment.created' || eventType === 'adjustment.updated') {
      const transactionId = typeof data.transaction_id === 'string' ? data.transaction_id : '';
      const action = String(data.action || data.adjustment_type || '').toLowerCase();
      const type = String(data.type || data.refund_type || '').toLowerCase();
      const full = type === 'full' || data.full_refund === true || data.refund_type === 'full';
      const adjustmentStatus = String(data.status || 'approved').toLowerCase();
      if (transactionId && full && action === 'refund' && adjustmentStatus === 'approved') {
        const result = await db.prepare(`
          UPDATE access_grants
          SET active=0, event_occurred_at=?, updated_at=?
          WHERE id=? AND plan='lifetime' AND event_occurred_at <= ?
        `).bind(occurredAt, now, `paddle_transaction:${transactionId}`, occurredAt).run();
        applied = Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
        reason = applied ? 'refund_revoked_access' : 'no_matching_lifetime_purchase';
      } else if (transactionId && full && ['chargeback_reverse', 'chargeback_reversed'].includes(action)) {
        const result = await db.prepare(`
          UPDATE access_grants
          SET active=1, event_occurred_at=?, updated_at=?
          WHERE id=? AND plan='lifetime' AND event_occurred_at <= ?
        `).bind(occurredAt, now, `paddle_transaction:${transactionId}`, occurredAt).run();
        applied = Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
        reason = applied ? 'refund_reversal_restored_access' : 'no_matching_lifetime_purchase';
      } else if (transactionId && action === 'chargeback' && full) {
        const result = await db.prepare(`
          UPDATE access_grants SET active=0, event_occurred_at=?, updated_at=? WHERE id=? AND event_occurred_at <= ?
        `).bind(occurredAt, now, `paddle_transaction:${transactionId}`, occurredAt).run();
        applied = Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
      }
    }

    await finishClaim(db, eventId, applied);
    return { received: true, duplicate: false, applied, reason };
  } catch (error) {
    try {
      await releaseClaim(db, eventId);
    } catch {
      // Preserve the original provider event failure for Paddle retry.
    }
    throw error;
  }
}

export async function verifyPaddleSignature(rawBody, header, secret, options = {}) {
  if (!secret || typeof rawBody !== 'string' || typeof header !== 'string' || !header) return false;
  const values = new Map();
  const signatures = [];
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 'h1') signatures.push(value);
    else values.set(key, value);
  }
  const timestamp = values.get('ts');
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds)) return false;
  const now = options.now ?? Date.now();
  const toleranceSeconds = Number(options.toleranceSeconds ?? options.tolerance ?? 300);
  const age = Math.abs(Math.floor(now / 1000) - timestampSeconds);
  if (!Number.isFinite(age) || age > toleranceSeconds) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}:${rawBody}`));
  const expected = [...new Uint8Array(signed)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return signatures.some(candidate => constantTimeEqual(candidate.toLowerCase(), expected));
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const length = Math.max(left.length, right.length);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

export async function hasFeature(db, subject, feature = FEATURE, now = Date.now()) {
  if (!subject || !feature) return false;
  const row = await db.prepare(`
    SELECT 1 AS allowed FROM access_grants
    WHERE subject=? AND feature=? AND active=1
      AND (
        plan='lifetime'
        OR (expires_at IS NOT NULL AND expires_at > ?)
      )
    LIMIT 1
  `).bind(subject, feature, now).first();
  return Boolean(row);
}

const LANGUAGES = new Set(['fr', 'ro', 'en']);

function requiredText(value, field, maxLength) {
  if (typeof value !== 'string') throw new TypeError(`${field} is required.`);
  const trimmed = value.trim();
  if (!trimmed) throw new TypeError(`${field} is required.`);
  if (trimmed.length > maxLength) throw new TypeError(`${field} is too long.`);
  return trimmed;
}

export async function listSavedTemplates(db, subject, limit = TEMPLATE_LIMIT) {
  const result = await db.prepare(`
    SELECT id,name,language,message,created_at,updated_at
    FROM saved_templates WHERE subject=? ORDER BY updated_at DESC, id ASC LIMIT ?
  `).bind(subject, Math.max(1, Math.min(TEMPLATE_LIMIT, Number(limit) || TEMPLATE_LIMIT))).all();
  return result.results ?? result ?? [];
}

export async function createSavedTemplate(db, subject, input, now = Date.now()) {
  const name = requiredText(input?.name, 'name', 60);
  const message = requiredText(input?.message, 'message', 400);
  const language = input?.language;
  if (typeof language !== 'string' || !LANGUAGES.has(language)) throw new TypeError('language is invalid.');
  if (typeof subject !== 'string' || !subject) throw new TypeError('An authenticated subject is required.');
  const id = random();
  const inserted = await db.prepare(`
    INSERT INTO saved_templates (subject,id,name,language,message,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?
    WHERE (SELECT COUNT(*) FROM saved_templates WHERE subject=?) < ?
  `).bind(subject, id, name, language, message, now, now, subject, TEMPLATE_LIMIT).run();
  if (Number(inserted?.meta?.changes ?? inserted?.changes ?? 0) !== 1) {
    const error = new Error('Saved template limit reached.');
    error.code = 'template_limit';
    throw error;
  }
  return { id, name, language, message, created_at: now, updated_at: now };
}

export async function deleteSavedTemplate(db, subject, id) {
  if (typeof id !== 'string' || !id || id.length > 128 || typeof subject !== 'string' || !subject) return false;
  const result = await db.prepare('DELETE FROM saved_templates WHERE subject=? AND id=?').bind(subject, id).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0) === 1;
}

function random() {
  return crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
}

// Kept explicit for audit: no pay-per-use, credit, ad, affiliate, lead,
// marketplace, white-label, API, export, report, reward or usage provider is active.
export const INACTIVE_MONETIZATION_PROVIDERS = Object.freeze([
  'adsense',
  'google_ad_manager',
  'affiliate',
  'lead_generation',
  'marketplace',
  'white_labeling',
  'api_licensing',
  'usage_based',
  'premium_exports',
  'paid_reports',
  'pay_per_use',
  'credits',
  'rewarded_ads',
]);
